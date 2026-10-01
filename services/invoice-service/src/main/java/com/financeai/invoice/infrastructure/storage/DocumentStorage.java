package com.financeai.invoice.infrastructure.storage;

import io.minio.*;
import io.minio.errors.ErrorResponseException;
import jakarta.annotation.PostConstruct;
import lombok.extern.slf4j.Slf4j;
import okhttp3.OkHttpClient;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.InputStream;
import java.util.concurrent.TimeUnit;

/**
 * MinIO wrapper. The app must boot even when MinIO is down, so the bucket is ensured
 * at startup on a best-effort basis and retried lazily on the first upload.
 */
@Slf4j
@Component
public class DocumentStorage {

    private final MinioClient client;
    private final String bucket;
    private volatile boolean bucketReady = false;

    public DocumentStorage(@Value("${minio.endpoint}") String endpoint,
                           @Value("${minio.access-key}") String accessKey,
                           @Value("${minio.secret-key}") String secretKey,
                           @Value("${minio.bucket}") String bucket) {
        // Bounded timeouts: a hung MinIO must not pin request threads for minutes.
        var http = new OkHttpClient.Builder()
                .connectTimeout(3, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .callTimeout(30, TimeUnit.SECONDS)
                .build();
        this.client = MinioClient.builder().endpoint(endpoint).credentials(accessKey, secretKey).httpClient(http).build();
        this.bucket = bucket;
    }

    @PostConstruct
    void init() {
        try {
            ensureBucket();
        } catch (Exception e) {
            log.warn("MinIO not reachable at startup ({}); bucket '{}' will be created on first upload", e.getMessage(), bucket);
        }
    }

    /** Streams the content to MinIO; {@code size} must be the exact byte length. */
    public void put(String key, InputStream content, long size, String contentType) {
        try {
            ensureBucket();
            client.putObject(PutObjectArgs.builder().bucket(bucket).object(key)
                    .stream(content, size, -1)
                    .contentType(contentType).build());
        } catch (Exception e) {
            throw new DocumentStorageException("Could not store document", e);
        }
    }

    /** Best effort: used to clean up an upload whose database row could not be written. */
    public void deleteQuietly(String key) {
        try {
            client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(key).build());
        } catch (Exception e) {
            log.warn("Could not delete orphaned object {}: {}", key, e.getMessage());
        }
    }

    /** Returns null when the object does not exist. Caller must close the stream. */
    public InputStream get(String key) {
        try {
            return client.getObject(GetObjectArgs.builder().bucket(bucket).object(key).build());
        } catch (ErrorResponseException e) {
            var code = e.errorResponse().code();
            if ("NoSuchKey".equals(code) || "NoSuchBucket".equals(code)) return null;
            throw new DocumentStorageException("Could not read document", e);
        } catch (Exception e) {
            throw new DocumentStorageException("Could not read document", e);
        }
    }

    private synchronized void ensureBucket() throws Exception {
        if (bucketReady) return;
        if (!client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build())) {
            client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
            log.info("Created MinIO bucket '{}'", bucket);
        }
        bucketReady = true;
    }
}
