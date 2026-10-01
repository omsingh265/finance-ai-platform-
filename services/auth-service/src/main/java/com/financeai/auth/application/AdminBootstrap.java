package com.financeai.auth.application;

import com.financeai.auth.domain.Role;
import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.persistence.RoleRepository;
import com.financeai.auth.infrastructure.persistence.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;

/** Ensures the admin account from ADMIN_EMAIL / ADMIN_PASSWORD exists, is enabled and has role ADMIN. */
@Component
public class AdminBootstrap implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AdminBootstrap.class);
    static final String ADMIN_ROLE = "ADMIN";

    private final UserRepository users;
    private final RoleRepository roles;
    private final PasswordEncoder encoder;
    private final String email;
    private final String password;

    public AdminBootstrap(UserRepository users, RoleRepository roles, PasswordEncoder encoder,
                          @Value("${bootstrap.admin.email}") String email,
                          @Value("${bootstrap.admin.password}") String password) {
        if (email == null || email.isBlank() || password == null || password.isBlank()) {
            throw new IllegalStateException("ADMIN_EMAIL and ADMIN_PASSWORD must be set");
        }
        this.users = users;
        this.roles = roles;
        this.encoder = encoder;
        this.email = email.trim();
        this.password = password;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        Role adminRole = roles.findByName(ADMIN_ROLE).orElseGet(() -> roles.save(new Role(ADMIN_ROLE)));
        User user = users.findByEmail(email).orElse(null);
        boolean changed = false;

        if (user == null) {
            user = new User();
            user.setEmail(email);
            user.setPassword(encoder.encode(password));
            user.getRoles().add(adminRole);
            users.save(user);
            log.info("Created bootstrap admin user {}", email);
            return;
        }
        // re-hash only when needed: BCrypt salts differ, so always re-encoding would dirty the row every start
        if (!encoder.matches(password, user.getPassword())) {
            user.setPassword(encoder.encode(password));
            changed = true;
        }
        if (!user.isEnabled()) {
            user.setEnabled(true);
            changed = true;
        }
        if (user.getRoles().stream().noneMatch(r -> ADMIN_ROLE.equals(r.getName()))) {
            user.getRoles().add(adminRole);
            changed = true;
        }
        if (changed) {
            user.setUpdatedAt(OffsetDateTime.now());
            users.save(user);
            log.info("Updated bootstrap admin user {}", email);
        }
    }
}
