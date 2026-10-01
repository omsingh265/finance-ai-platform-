package com.financeai.invoice.application;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class FileSnifferTest {

    @Test
    void recognisesAllowedTypes() {
        assertEquals("application/pdf", FileSniffer.sniff("%PDF-1.7\n...".getBytes(StandardCharsets.US_ASCII)));
        assertEquals("image/png", FileSniffer.sniff(new byte[]{(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0}));
        assertEquals("image/jpeg", FileSniffer.sniff(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0}));
        assertEquals("text/plain", FileSniffer.sniff("Invoice №42\nTotal: 10€\n".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void rejectsBinaryAndInvalidUtf8() {
        assertNull(FileSniffer.sniff(new byte[]{'M', 'Z', 0, 1, 2}));           // executable
        assertNull(FileSniffer.sniff(new byte[]{(byte) 0xC3, (byte) 0x28}));    // invalid UTF-8
        assertNull(FileSniffer.sniff("<html>\u0000".getBytes(StandardCharsets.UTF_8)));
        assertNull(FileSniffer.sniff(new byte[0]));
    }

    @Test
    void multibyteCharacterCutAtWindowEndIsStillText() {
        var bytes = new byte[FileSniffer.HEAD_BYTES];
        java.util.Arrays.fill(bytes, (byte) 'a');
        bytes[bytes.length - 2] = (byte) 0xE2; // first two bytes of a 3-byte char, cut off by the window
        bytes[bytes.length - 1] = (byte) 0x82;
        assertEquals("text/plain", FileSniffer.sniff(bytes));
    }
}
