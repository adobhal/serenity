-- Rename misleading webhook secret column; ciphertext may exceed 128 chars when encrypted.
ALTER TABLE wms_connections
  RENAME COLUMN webhook_secret_hash TO webhook_secret_ciphertext;

ALTER TABLE wms_connections
  ALTER COLUMN webhook_secret_ciphertext TYPE TEXT;