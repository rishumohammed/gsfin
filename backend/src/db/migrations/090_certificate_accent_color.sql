-- 090_certificate_accent_color.sql
-- Add per-certification certificate ribbon accent color across qualifications, exams, and issued certificates

ALTER TABLE qualifications ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

ALTER TABLE exams ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

ALTER TABLE public_exams ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

ALTER TABLE certificates ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

ALTER TABLE public_exam_issued_certificates ADD COLUMN certificate_accent_color VARCHAR(20) NULL;

