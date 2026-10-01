package com.financeai.notification.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.financeai.notification.domain.Channel;
import com.financeai.notification.domain.Severity;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Pure mapping: Kafka event -> notifications to create (CONTRACTS §4). */
@Component
public class NotificationMapper {

    static final String FINANCE_TEAM = "finance-team@example.com";

    public List<NotificationDraft> map(String topic, JsonNode event) {
        JsonNode d = event.path("data");
        List<NotificationDraft> out = new ArrayList<>();
        switch (topic) {
            case "invoice.created" -> {
                String num = str(d, "invoiceNumber", "#" + str(d, "id", "?"));
                out.add(inApp("Invoice " + num + " received",
                        "Invoice " + num + " from " + str(d, "vendorName", "unknown vendor") + " for "
                                + money(d.path("totalAmount"), str(d, "currency", "USD")) + " is awaiting review.",
                        Severity.INFO, "INVOICE", str(d, "id", event)));
            }
            case "invoice.analyzed" -> {
                if ("HIGH".equals(str(d, "riskLevel", ""))) {
                    String id = str(d, "invoiceId", "?");
                    String title = "High-risk invoice #" + id + " flagged (score " + str(d, "riskScore", "?") + ")";
                    String msg = str(d, "summary", "AI analysis flagged this invoice as high risk.");
                    out.add(inApp(title, msg, Severity.WARNING, "INVOICE", id));
                    out.add(email(FINANCE_TEAM, title, msg, "INVOICE", id));
                }
            }
            case "invoice.status_changed" -> {
                String num = str(d, "invoiceNumber", "#" + str(d, "invoiceId", "?"));
                String amount = money(d.path("totalAmount"), str(d, "currency", "USD"));
                String id = str(d, "invoiceId", "?");
                switch (str(d, "status", "")) {
                    case "APPROVED" -> out.add(inApp("Invoice " + num + " approved — " + amount,
                            "Invoice " + num + " (" + str(d, "vendorName", "unknown vendor")
                                    + ") was approved and queued for payment.", Severity.INFO, "INVOICE", id));
                    case "REJECTED" -> out.add(inApp("Invoice " + num + " rejected — " + amount,
                            "Invoice " + num + " was rejected. Reason: " + str(d, "reason", "not given") + ".",
                            Severity.WARNING, "INVOICE", id));
                    case "PAID" -> out.add(inApp("Invoice " + num + " paid — " + amount,
                            "Invoice " + num + " (" + str(d, "vendorName", "unknown vendor") + ") has been paid.",
                            Severity.SUCCESS, "INVOICE", id));
                    default -> { /* PENDING etc.: nothing to tell anyone */ }
                }
            }
            case "payment.completed" -> {
                String ref = str(d, "reference", "#" + str(d, "paymentId", "?"));
                String title = "Payment " + ref + " completed — " + money(d.path("amount"), str(d, "currency", "USD"));
                String msg = "Invoice " + str(d, "invoiceNumber", "#" + str(d, "invoiceId", "?")) + " was paid to "
                        + str(d, "vendorName", "unknown vendor") + ".";
                String id = str(d, "paymentId", "?");
                out.add(inApp(title, msg, Severity.SUCCESS, "PAYMENT", id));
                out.add(email(FINANCE_TEAM, title, msg, "PAYMENT", id));
            }
            case "payment.failed" -> {
                String ref = str(d, "reference", "#" + str(d, "paymentId", "?"));
                String title = "Payment " + ref + " failed — " + money(d.path("amount"), str(d, "currency", "USD"));
                String msg = "Payment for invoice " + str(d, "invoiceNumber", "#" + str(d, "invoiceId", "?"))
                        + " (" + str(d, "vendorName", "unknown vendor") + ") failed: "
                        + str(d, "failureReason", "unknown reason") + ".";
                String id = str(d, "paymentId", "?");
                out.add(inApp(title, msg, Severity.ERROR, "PAYMENT", id));
                out.add(email(FINANCE_TEAM, title, msg, "PAYMENT", id));
            }
            default -> { }
        }
        return out;
    }

    static String money(JsonNode amount, String currency) {
        if (amount == null || amount.isMissingNode() || amount.isNull()) return "amount n/a";
        String formatted = String.format(Locale.US, "%,.2f", new BigDecimal(amount.asText()));
        return ("USD".equals(currency) ? "$" : currency + " ") + formatted;
    }

    private static String str(JsonNode n, String field, String fallback) {
        JsonNode v = n.path(field);
        return v.isMissingNode() || v.isNull() || v.asText().isBlank() ? fallback : v.asText();
    }

    // fallback entity id from the envelope when data has no id
    private static String str(JsonNode data, String field, JsonNode envelope) {
        return str(data, field, envelope.path("entityId").asText("?"));
    }

    private static NotificationDraft inApp(String title, String msg, Severity s, String type, String id) {
        return new NotificationDraft(Channel.IN_APP, "ALL", title, msg, s, type, id);
    }

    private static NotificationDraft email(String to, String title, String msg, String type, String id) {
        return new NotificationDraft(Channel.EMAIL, to, title, msg, Severity.INFO, type, id);
    }
}
