package com.travel2go.backend.config;

import com.travel2go.backend.security.CloudRunOidcTokenProvider;
import feign.RequestInterceptor;
import feign.RequestTemplate;
import org.springframework.context.annotation.Configuration;

/**
 * Attaches a Cloud Run OIDC ID token in {@code X-Serverless-Authorization} when
 * calling internal {@code *.run.app} backends (such as {@code notification-service}).
 */
@Configuration
public class FeignOidcConfig implements RequestInterceptor {

    @Override
    public void apply(RequestTemplate template) {
        if (template.feignTarget() != null) {
            CloudRunOidcTokenProvider.getIdTokenForUrl(template.feignTarget().url())
                    .ifPresent(token -> template.header(
                            CloudRunOidcTokenProvider.SERVERLESS_AUTH_HEADER, "Bearer " + token));
        }
    }
}
