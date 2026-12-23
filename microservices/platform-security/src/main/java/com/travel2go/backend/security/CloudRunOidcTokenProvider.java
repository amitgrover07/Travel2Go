package com.travel2go.backend.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fetches and caches Google Cloud Run OIDC identity tokens from the GCE metadata
 * server so service-to-service calls can authenticate to {@code --no-allow-unauthenticated}
 * Cloud Run backends via {@code X-Serverless-Authorization: Bearer <id_token>} without
 * clobbering the end-user JWT in {@code Authorization}.
 *
 * <p>No-ops outside Cloud Run (when {@code K_SERVICE} is unset and
 * {@code GCP_CLOUDRUN_OIDC_ENABLED} is not {@code true}) and for non-{@code .run.app} hosts.
 */
public final class CloudRunOidcTokenProvider {

    public static final String SERVERLESS_AUTH_HEADER = "X-Serverless-Authorization";

    private static final Logger log = LoggerFactory.getLogger(CloudRunOidcTokenProvider.class);
    private static final String METADATA_URL =
            "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity";
    private static final Duration REFRESH_SKEW = Duration.ofMinutes(5);
    private static final Duration DEFAULT_TTL = Duration.ofMinutes(45);
    private static final Pattern EXP_PATTERN = Pattern.compile("\"exp\"\\s*:\\s*(\\d+)");

    private static final HttpClient HTTP_CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .build();

    private static final ConcurrentHashMap<String, CachedToken> CACHE = new ConcurrentHashMap<>();

    private CloudRunOidcTokenProvider() {}

    public static boolean isEnabled() {
        String explicit = System.getenv("GCP_CLOUDRUN_OIDC_ENABLED");
        if (explicit != null && !explicit.isBlank()) {
            return Boolean.parseBoolean(explicit);
        }
        String prop = System.getProperty("gcp.cloudrun.oidc.enabled");
        if (prop != null && !prop.isBlank()) {
            return Boolean.parseBoolean(prop);
        }
        String kService = System.getenv("K_SERVICE");
        return kService != null && !kService.isBlank();
    }

    public static String audienceFor(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost();
            if (host == null || !host.endsWith(".run.app")) {
                return null;
            }
            return "https://" + host;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    public static Optional<String> getIdTokenForUrl(String targetUrl) {
        if (!isEnabled()) {
            return Optional.empty();
        }
        String audience = audienceFor(targetUrl);
        if (audience == null) {
            return Optional.empty();
        }
        return getIdToken(audience);
    }

    public static Optional<String> getIdToken(String audience) {
        Instant now = Instant.now();
        CachedToken cached = CACHE.get(audience);
        if (cached != null && now.isBefore(cached.refreshAt())) {
            return Optional.of(cached.token());
        }
        try {
            String encodedAudience = URLEncoder.encode(audience, StandardCharsets.UTF_8);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(METADATA_URL + "?audience=" + encodedAudience + "&format=full"))
                    .header("Metadata-Flavor", "Google")
                    .timeout(Duration.ofSeconds(3))
                    .GET()
                    .build();
            HttpResponse<String> response = HTTP_CLIENT.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() != 200 || response.body() == null || response.body().isBlank()) {
                log.warn("Failed to fetch Cloud Run ID token for audience {} (HTTP {})", audience, response.statusCode());
                return Optional.empty();
            }
            String token = response.body().trim();
            Instant refreshAt = computeRefreshTime(token, now);
            CACHE.put(audience, new CachedToken(token, refreshAt));
            return Optional.of(token);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("Interrupted while fetching Cloud Run ID token for audience {}", audience);
            return Optional.empty();
        } catch (Exception e) {
            log.warn("Error fetching Cloud Run ID token for audience {}: {}", audience, e.getMessage());
            return Optional.empty();
        }
    }

    private static Instant computeRefreshTime(String jwt, Instant now) {
        try {
            String[] parts = jwt.split("\\.");
            if (parts.length >= 2) {
                String payload = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8);
                Matcher matcher = EXP_PATTERN.matcher(payload);
                if (matcher.find()) {
                    Instant exp = Instant.ofEpochSecond(Long.parseLong(matcher.group(1)));
                    Instant candidate = exp.minus(REFRESH_SKEW);
                    if (candidate.isAfter(now.plusSeconds(30))) {
                        return candidate;
                    }
                }
            }
        } catch (Exception ignored) {
            // Fall back to default TTL.
        }
        return now.plus(DEFAULT_TTL);
    }

    private record CachedToken(String token, Instant refreshAt) {}
}
