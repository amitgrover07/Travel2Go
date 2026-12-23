package com.travel2go.apigateway.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.cloud.gateway.filter.RouteToRequestUrlFilter;
import org.springframework.cloud.gateway.support.ServerWebExchangeUtils;
import org.springframework.core.Ordered;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.server.ServerWebExchange;
import reactor.core.publisher.Mono;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Attaches a Google Cloud Run OIDC identity token in {@code X-Serverless-Authorization}
 * when forwarding to {@code --no-allow-unauthenticated} {@code *.run.app} services,
 * leaving the caller's {@code Authorization} header (end-user JWT) untouched.
 *
 * <p>Active only on Cloud Run ({@code K_SERVICE} set) or when
 * {@code GCP_CLOUDRUN_OIDC_ENABLED=true}.
 */
@Component
public class CloudRunOidcGlobalFilter implements GlobalFilter, Ordered {

    static final String SERVERLESS_AUTH_HEADER = "X-Serverless-Authorization";

    private static final Logger log = LoggerFactory.getLogger(CloudRunOidcGlobalFilter.class);
    private static final String METADATA_URL =
            "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity";
    private static final Duration REFRESH_SKEW = Duration.ofMinutes(5);
    private static final Duration DEFAULT_TTL = Duration.ofMinutes(45);
    private static final Pattern EXP_PATTERN = Pattern.compile("\"exp\"\\s*:\\s*(\\d+)");

    private final WebClient webClient;
    private final ConcurrentHashMap<String, CachedToken> cache = new ConcurrentHashMap<>();

    public CloudRunOidcGlobalFilter() {
        this.webClient = WebClient.builder().build();
    }

    @Override
    public int getOrder() {
        return RouteToRequestUrlFilter.ROUTE_TO_URL_FILTER_ORDER + 1;
    }

    @Override
    public Mono<Void> filter(ServerWebExchange exchange, GatewayFilterChain chain) {
        if (!isEnabled()) {
            return chain.filter(exchange);
        }
        URI targetUri = exchange.getAttribute(ServerWebExchangeUtils.GATEWAY_REQUEST_URL_ATTR);
        if (targetUri == null || targetUri.getHost() == null || !targetUri.getHost().endsWith(".run.app")) {
            return chain.filter(exchange);
        }
        String audience = "https://" + targetUri.getHost();
        return getIdToken(audience)
                .flatMap(token -> {
                    ServerHttpRequest mutated = exchange.getRequest().mutate()
                            .header(SERVERLESS_AUTH_HEADER, "Bearer " + token)
                            .build();
                    return chain.filter(exchange.mutate().request(mutated).build());
                })
                .switchIfEmpty(Mono.defer(() -> chain.filter(exchange)));
    }

    private boolean isEnabled() {
        String explicit = System.getenv("GCP_CLOUDRUN_OIDC_ENABLED");
        if (explicit != null && !explicit.isBlank()) {
            return Boolean.parseBoolean(explicit);
        }
        String kService = System.getenv("K_SERVICE");
        return kService != null && !kService.isBlank();
    }

    private Mono<String> getIdToken(String audience) {
        Instant now = Instant.now();
        CachedToken cached = cache.get(audience);
        if (cached != null && now.isBefore(cached.refreshAt())) {
            return Mono.just(cached.token());
        }
        String encodedAudience = URLEncoder.encode(audience, StandardCharsets.UTF_8);
        return webClient.get()
                .uri(METADATA_URL + "?audience=" + encodedAudience + "&format=full")
                .header("Metadata-Flavor", "Google")
                .retrieve()
                .bodyToMono(String.class)
                .timeout(Duration.ofSeconds(3))
                .map(String::trim)
                .filter(token -> !token.isEmpty())
                .doOnNext(token -> cache.put(audience, new CachedToken(token, computeRefreshTime(token, now))))
                .onErrorResume(e -> {
                    log.warn("Failed to fetch Cloud Run ID token for audience {}: {}", audience, e.getMessage());
                    return Mono.empty();
                });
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
