-- 091_legacy_certificate_metadata.sql
-- Add optional qualification_number, cpd_points, and certificate_accent_color overrides to legacy_certificates

ALTER TABLE legacy_certificates ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE legacy_certificates ADD COLUMN cpd_points INT NULL;
ALTER TABLE legacy_certificates ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

