package com.financeai.invoice.application;

import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/** Detects the real type of an upload from its first bytes; the declared type / extension is never trusted. */
public final class FileSniffer {

    public static final int HEAD_BYTES = 8192;
    private static final byte[] PDF = {'%', 'P', 'D', 'F'};
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A};
    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF};

    private FileSniffer() {}

    /** @return application/pdf, image/png, image/jpeg, text/plain, or null when nothing allowed matches. */
    public static String sniff(byte[] head) {
        if (head == null || head.length == 0) return null;
        if (startsWith(head, PDF)) return "application/pdf";
        if (startsWith(head, PNG)) return "image/png";
        if (startsWith(head, JPEG)) return "image/jpeg";
        return isPlainText(head) ? "text/plain" : null;
    }

    /** Valid UTF-8 without NUL / control bytes (a multibyte char cut at the end of the window is fine). */
    static boolean isPlainText(byte[] head) {
        for (byte b : head) {
            if (b == 0) return false;
            if ((b & 0xFF) < 0x20 && b != '\n' && b != '\r' && b != '\t' && b != '\f') return false;
        }
        var decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        boolean endOfInput = head.length < HEAD_BYTES; // a full window may end mid-character
        var result = decoder.decode(ByteBuffer.wrap(head),
                CharBuffer.allocate(head.length + 1), endOfInput);
        return !result.isError();
    }

    private static boolean startsWith(byte[] data, byte[] prefix) {
        return data.length >= prefix.length && Arrays.equals(Arrays.copyOf(data, prefix.length), prefix);
    }
}
