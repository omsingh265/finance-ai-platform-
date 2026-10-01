package com.financeai.vendor.infrastructure.web;

import com.financeai.vendor.application.ConflictException;
import com.financeai.vendor.application.VendorService;
import com.financeai.vendor.application.dto.PageResponse;
import com.financeai.vendor.infrastructure.security.SecurityConfig;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(VendorController.class)
@Import({SecurityConfig.class, GlobalExceptionHandler.class, CorrelationIdFilter.class})
@TestPropertySource(properties = "security.internal-token=tok")
class VendorSecurityTest {

    private static final String BODY = "{\"name\":\"Acme\",\"email\":\"a@acme.com\"}";

    @Autowired MockMvc mvc;
    @MockBean VendorService service;

    private MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder b, String role) {
        return b.header("X-Internal-Token", "tok").header("X-User-Email", "u@x.com").header("X-User-Role", role)
                .header("X-User-Id", "1");
    }

    @Test
    void withoutInternalTokenEverythingIsUnauthorized() throws Exception {
        mvc.perform(get("/vendors").header("X-User-Email", "admin@x.com").header("X-User-Role", "ADMIN"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/vendors").header("X-Internal-Token", "wrong").header("X-User-Email", "admin@x.com")
                        .header("X-User-Role", "ADMIN"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void readOnlyRolesCanReadButNotWrite() throws Exception {
        when(service.list(any(), any(), any(), anyInt(), anyInt()))
                .thenReturn(new PageResponse<>(List.of(), 0, 20, 0, 0, true));
        for (var role : List.of("EMPLOYEE", "AUDITOR", "CFO")) {
            mvc.perform(as(get("/vendors"), role)).andExpect(status().isOk());
            mvc.perform(as(post("/vendors").contentType(MediaType.APPLICATION_JSON).content(BODY), role))
                    .andExpect(status().isForbidden());
            mvc.perform(as(put("/vendors/1").contentType(MediaType.APPLICATION_JSON).content("{}"), role))
                    .andExpect(status().isForbidden());
            mvc.perform(as(delete("/vendors/1"), role)).andExpect(status().isForbidden());
        }
    }

    @Test
    void adminAndFinanceManagerCanWrite() throws Exception {
        for (var role : List.of("ADMIN", "FINANCE_MANAGER")) {
            mvc.perform(as(post("/vendors").contentType(MediaType.APPLICATION_JSON).content(BODY), role))
                    .andExpect(status().isCreated());
            mvc.perform(as(delete("/vendors/1"), role)).andExpect(status().isNoContent());
        }
    }

    @Test
    void concurrentDuplicateSurfacesAs409() throws Exception {
        when(service.create(any(), any())).thenThrow(new DataIntegrityViolationException("uk_vendors_email"));
        mvc.perform(as(post("/vendors").contentType(MediaType.APPLICATION_JSON).content(BODY), "ADMIN"))
                .andExpect(status().isConflict());
        org.mockito.Mockito.doThrow(new ConflictException("Email already in use")).when(service).create(any(), any());
        mvc.perform(as(post("/vendors").contentType(MediaType.APPLICATION_JSON).content(BODY), "ADMIN"))
                .andExpect(status().isConflict());
    }

    @Test
    void validationErrorIs400AndCorrelationIdIsEchoed() throws Exception {
        mvc.perform(as(post("/vendors").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"\"}"), "ADMIN")
                        .header("X-Correlation-Id", "abc-1"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("X-Correlation-Id", "abc-1"));
    }

    @Test
    void unexpectedErrorsDoNotLeakDetails() throws Exception {
        when(service.getById(1L)).thenThrow(new RuntimeException("secret jdbc url jdbc:postgresql://db"));
        mvc.perform(as(get("/vendors/1"), "ADMIN"))
                .andExpect(status().isInternalServerError())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("secret"))));
    }
}
