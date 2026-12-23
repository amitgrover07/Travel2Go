package com.travel2go.backend.config;

import com.travel2go.backend.security.CloudRunOidcTokenProvider;
import feign.RequestInterceptor;
import feign.RequestTemplate;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

@Configuration
public class FeignConfig implements RequestInterceptor {

    @Override
    public void apply(RequestTemplate template) {
        if (template.feignTarget() != null) {
            CloudRunOidcTokenProvider.getIdTokenForUrl(template.feignTarget().url())
                    .ifPresent(token -> template.header(
                            CloudRunOidcTokenProvider.SERVERLESS_AUTH_HEADER, "Bearer " + token));
        }
        ServletRequestAttributes attributes = (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        if (attributes != null) {
            HttpServletRequest request = attributes.getRequest();
            String authorizationHeader = request.getHeader("Authorization");
            if (authorizationHeader != null) {
                template.header("Authorization", authorizationHeader);
            }
        }
    }
}
