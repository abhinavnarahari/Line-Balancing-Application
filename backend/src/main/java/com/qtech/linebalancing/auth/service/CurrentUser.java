package com.qtech.linebalancing.auth.service;

import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

/** Who is making the current change, for audit trails. */
public final class CurrentUser {

    private CurrentUser() {
    }

    /** Full name of the signed-in user, or "System" for startup/background work. */
    public static String name() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof AppUserPrincipal p && p.getFullName() != null
                && !p.getFullName().isBlank()) {
            return p.getFullName();
        }
        return "System";
    }
}
