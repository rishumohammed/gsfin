-- 089_certificate_metadata_fields.sql
-- Add qualification number, subtitle, CPD points, achievement, and status fields for dynamic GSFIN certificates

ALTER TABLE qualifications ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE qualifications ADD COLUMN cpd_points INT DEFAULT 18;

ALTER TABLE exams ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE exams ADD COLUMN qualification_subtitle VARCHAR(255) NULL;
ALTER TABLE exams ADD COLUMN cpd_points INT DEFAULT 18;

ALTER TABLE public_exams ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE public_exams ADD COLUMN qualification_subtitle VARCHAR(255) NULL;
ALTER TABLE public_exams ADD COLUMN cpd_points INT DEFAULT 18;

ALTER TABLE certificates ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE certificates ADD COLUMN qualification_subtitle VARCHAR(255) NULL;
ALTER TABLE certificates ADD COLUMN cpd_points INT NULL;
ALTER TABLE certificates ADD COLUMN achievement VARCHAR(100) DEFAULT 'DISTINCTION';

ALTER TABLE public_exam_issued_certificates ADD COLUMN qualification_number VARCHAR(100) NULL;
ALTER TABLE public_exam_issued_certificates ADD COLUMN qualification_subtitle VARCHAR(255) NULL;
ALTER TABLE public_exam_issued_certificates ADD COLUMN cpd_points INT NULL;
ALTER TABLE public_exam_issued_certificates ADD COLUMN achievement VARCHAR(100) DEFAULT 'PASS';
ALTER TABLE public_exam_issued_certificates ADD COLUMN status ENUM('active', 'revoked') DEFAULT 'active';

