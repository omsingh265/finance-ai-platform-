package com.financeai.auth.application;

import com.financeai.auth.domain.Role;
import com.financeai.auth.domain.User;
import com.financeai.auth.infrastructure.persistence.RoleRepository;
import com.financeai.auth.infrastructure.persistence.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class AdminBootstrapTest {

    private final UserRepository users = mock(UserRepository.class);
    private final RoleRepository roles = mock(RoleRepository.class);
    private final PasswordEncoder encoder = new BCryptPasswordEncoder(4);
    private final Role admin = new Role("ADMIN");

    private AdminBootstrap bootstrap() {
        when(roles.findByName("ADMIN")).thenReturn(Optional.of(admin));
        return new AdminBootstrap(users, roles, encoder, "root@x.com", "S3cret-pass!");
    }

    @Test
    void createsMissingAdmin() {
        when(users.findByEmail("root@x.com")).thenReturn(Optional.empty());
        bootstrap().run(null);
        verify(users).save(argThat(u ->
            u.getEmail().equals("root@x.com") && u.isEnabled()
                && encoder.matches("S3cret-pass!", u.getPassword())
                && u.getRoles().contains(admin)));
    }

    @Test
    void updatesPasswordWhenHashDoesNotMatch() {
        User u = new User();
        u.setEmail("root@x.com");
        u.setPassword("!disabled");
        u.getRoles().add(admin);
        when(users.findByEmail("root@x.com")).thenReturn(Optional.of(u));
        bootstrap().run(null);
        verify(users).save(u);
        assertTrue(encoder.matches("S3cret-pass!", u.getPassword()));
    }

    @Test
    void reEnablesAndRestoresAdminRole() {
        User u = new User();
        u.setEmail("root@x.com");
        u.setPassword(encoder.encode("S3cret-pass!"));
        u.setEnabled(false);
        when(users.findByEmail("root@x.com")).thenReturn(Optional.of(u));
        bootstrap().run(null);
        verify(users).save(u);
        assertTrue(u.isEnabled());
        assertTrue(u.getRoles().contains(admin));
    }

    @Test
    void noOpWhenAlreadyCorrect() {
        User u = new User();
        u.setEmail("root@x.com");
        String hash = encoder.encode("S3cret-pass!");
        u.setPassword(hash);
        u.getRoles().add(admin);
        when(users.findByEmail("root@x.com")).thenReturn(Optional.of(u));
        bootstrap().run(null);
        verify(users, never()).save(any());
        assertEquals(hash, u.getPassword());
    }

    @Test
    void blankCredentialsFailFast() {
        assertThrows(IllegalStateException.class, () -> new AdminBootstrap(users, roles, encoder, "", "x"));
        assertThrows(IllegalStateException.class, () -> new AdminBootstrap(users, roles, encoder, "a@b.c", " "));
    }
}
