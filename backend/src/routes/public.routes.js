import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { pool } from '../db/connection.js';
import { CONTACT_STATUS } from '@aems/shared';
import { ensureQualificationsTable } from '../services/qualification-seeder.service.js';
import { ensureLegacyCertificatesTable } from '../services/legacy-certificates.service.js';

const router = express.Router();

// GET /api/public/config - Public system configuration (branding, contact)
router.get('/config', async (req, res) => {
  try {
    const [configs] = await pool.query(
      'SELECT `key`, `value` FROM system_config WHERE (`group` IN ("branding", "contact", "lms", "partner") AND `is_sensitive` = 0) OR `key` IN ("homepage_hero_image", "homepage_hero_image_url", "homepage_about_image", "homepage_about_image_url", "aboutpage_who_image", "aboutpage_who_image_url", "homepage_title", "homepage_subtitle", "homepage_about_title", "homepage_about_description", "homepage_bullets", "homepage_footer_text", "partner_countries", "partner_training_programs")'
    );
    const configMap = {};
    configs.forEach(c => configMap[c.key] = c.value);
    res.json(configMap);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /api/public/about - About page data
router.get('/about', async (req, res) => {
  try {
    const [info] = await pool.query('SELECT * FROM institute_info LIMIT 1');
    const [team] = await pool.query('SELECT * FROM team_members WHERE is_active = true ORDER BY order_index');
    const [recruiters] = await pool.query('SELECT * FROM recruiters WHERE is_active = true ORDER BY order_index');
    const [accreditations] = await pool.query('SELECT * FROM accreditations WHERE is_active = true ORDER BY order_index');
    const [testimonials] = await pool.query(`
      SELECT t.* 
      FROM testimonials t 
      WHERE t.is_active = true 
      ORDER BY t.is_featured DESC, t.order_index ASC
    `);

    res.json({
      instituteInfo: info[0] || {},
      team,
      recruiters,
      accreditations,
      testimonials
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/public/contact - Contact form submission
router.post('/contact', async (req, res) => {
  const { name, email, phone, subject, message } = req.body;

  if (!name || !email || !message) {
    return res.status(400).json({ message: 'Name, email, and message are required' });
  }

  try {
    const id = uuidv4();
    await pool.query(
      'INSERT INTO contact_submissions (id, name, email, phone, subject, message, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, name, email, phone, subject, message, CONTACT_STATUS.NEW]
    );

    res.status(201).json({ message: 'Your message has been sent successfully' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /api/public/leads & POST /api/public/inquiries - Submit partner/center lead
const handlePublicLeadSubmission = async (req, res) => {
  try {
    const {
      center_name,
      name,
      contact_name,
      organization_name,
      address,
      location,
      district,
      state,
      country,
      phone,
      whatsapp,
      website,
      message,
      email,
      programs,
      institution_type
    } = req.body;

    const leadCenter = center_name?.trim() || organization_name?.trim() || name?.trim();
    if (!leadCenter) {
      return res.status(400).json({ error: 'Center Name is required.' });
    }

    if (!phone?.trim() && !whatsapp?.trim() && !email?.trim()) {
      return res.status(400).json({ error: 'Please provide at least a Phone number, WhatsApp, or Email.' });
    }

    const id = uuidv4();
    const person = contact_name?.trim() || name?.trim() || leadCenter;
    const leadSubject = `Partner Center Lead: ${leadCenter}`;

    let leadMessage = message?.trim() || '';
    const extraDetails = [];
    if (programs && Array.isArray(programs) && programs.length > 0) {
      extraDetails.push(`Accreditation Programs: ${programs.join(', ')}`);
    }
    if (institution_type?.trim()) {
      extraDetails.push(`Institution Type: ${institution_type.trim()}`);
    }
    if (extraDetails.length > 0) {
      leadMessage = extraDetails.join('\n') + (leadMessage ? `\nNotes: ${leadMessage}` : '');
    }

    await pool.query(
      `INSERT INTO contact_submissions 
       (id, name, center_name, email, phone, whatsapp, address, location, district, state, country, website, subject, message, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`,
      [
        id,
        person,
        leadCenter,
        email?.trim() || null,
        phone?.trim() || null,
        whatsapp?.trim() || null,
        address?.trim() || null,
        location?.trim() || null,
        district?.trim() || null,
        state?.trim() || null,
        country?.trim() || null,
        website?.trim() || null,
        leadSubject,
        leadMessage || null
      ]
    );

    res.status(201).json({
      success: true,
      message: 'Thank you! Your center lead has been submitted successfully. Our accreditation team will contact you shortly.',
      id
    });
  } catch (error) {
    console.error('Error submitting public lead:', error);
    res.status(500).json({ error: 'Failed to submit lead inquiry. Please try again.' });
  }
};

router.post('/leads', handlePublicLeadSubmission);
router.post('/inquiries', handlePublicLeadSubmission);

// GET /api/public/exams/active - Fetch active public exams for the homepage
router.get('/exams/active', async (req, res) => {
  try {
    const [exams] = await pool.query(`
      SELECT 
        e.id, e.name, e.slug, e.description, e.duration_minutes, e.total_questions, e.total_marks,
        e.registration_start_date, e.registration_end_date, e.exam_start_date, e.exam_end_date, e.image_url, e.registration_status
      FROM public_exams e
      WHERE e.deleted_at IS NULL AND e.status = 'published'
      ORDER BY e.created_at DESC
    `);
    res.json(exams);
  } catch (error) {
    console.error('Fetch active exams error:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.get('/faqs', async (req, res) => {
  try {
    const [faqs] = await pool.query('SELECT id, question, answer FROM faqs WHERE is_active = 1 ORDER BY order_index ASC, id DESC');
    res.json(faqs);
  } catch (error) {
    console.error('Error fetching public FAQs:', error);
    res.status(500).json({ error: 'Server error' });
  }
});

// Helper for parsing JSON arrays
const parseJsonArray = (val) => {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (typeof val === 'object') return [val];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch (e) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return [val.trim()];
    }
    return [];
  }
};

// GET /api/public/qualifications - List all active qualifications for catalog & homepage
router.get('/qualifications', async (req, res) => {
  try {
    await ensureQualificationsTable();
    const [rows] = await pool.query(`
      SELECT 
        id, slug, name, subtitle, short_description, full_description, category, level,
        duration, assessment_type, validity, prerequisites, key_modules, who_should_attend,
        benefits, badge_tag, image_url, icon_name, order_index
      FROM qualifications
      WHERE is_active = 1 AND deleted_at IS NULL
      ORDER BY order_index ASC, id DESC
    `);

    const formatted = rows.map((q) => ({
      ...q,
      prerequisites: parseJsonArray(q.prerequisites),
      key_modules: parseJsonArray(q.key_modules),
      who_should_attend: parseJsonArray(q.who_should_attend),
      benefits: parseJsonArray(q.benefits)
    }));

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching public qualifications:', error);
    res.status(500).json({ error: 'Server error fetching qualifications' });
  }
});

// GET /api/public/qualifications/:slug - Get active qualification details by slug
router.get('/qualifications/:slug', async (req, res) => {
  try {
    await ensureQualificationsTable();
    const { slug } = req.params;
    const [rows] = await pool.query(`
      SELECT 
        id, slug, name, subtitle, short_description, full_description, category, level,
        duration, assessment_type, validity, prerequisites, key_modules, who_should_attend,
        benefits, badge_tag, image_url, icon_name, order_index
      FROM qualifications
      WHERE slug = ? AND is_active = 1 AND deleted_at IS NULL
    `, [slug]);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Qualification not found' });
    }

    const q = rows[0];
    res.json({
      ...q,
      prerequisites: parseJsonArray(q.prerequisites),
      key_modules: parseJsonArray(q.key_modules),
      who_should_attend: parseJsonArray(q.who_should_attend),
      benefits: parseJsonArray(q.benefits)
    });
  } catch (error) {
    console.error('Error fetching qualification by slug:', error);
    res.status(500).json({ error: 'Server error fetching qualification' });
  }
});

// GET /api/public/partners - List all active accredited partner training centers
router.get('/partners', async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        id, 
        name, 
        contact_email AS email, 
        contact_phone AS phone,
        status
      FROM organizations
      WHERE status = 'active'
      ORDER BY name ASC
    `);

    const formatted = rows.map((org, index) => ({
      id: org.id,
      centerCode: `GSFIN-ATC-${101 + index}`,
      name: org.name,
      country: org.country || 'International',
      city: org.city || 'Global Campus',
      institutionType: org.institution_type || 'Authorized Training Center',
      programs: parseJsonArray(org.programs || '["CODEX HACCP", "ISO 22000", "Food Safety"]'),
      email: org.email,
      phone: org.phone
    }));

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching public partners:', error);
    res.status(500).json({ error: 'Server error fetching partner centers' });
  }
});

// GET /api/public/certificates/verify - Public certificate registry verification
async function getPublicCertificateTemplateConfig() {
  try {
    const [rows] = await pool.query(
      "SELECT `key`, `value` FROM system_config WHERE `key` LIKE 'certificate_%'"
    );
    const map = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    return map;
  } catch (_) {
    return {};
  }
}

function buildVerifyUrl(certNumber, certConfig) {
  const base = String(certConfig?.certificate_verify_base_url || 'verify.gsfin.org/c/').replace(/^https?:\/\//, '');
  const normalized = base.endsWith('/') || base.endsWith('=') ? base : `${base}/`;
  const suffix = String(certNumber || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '0842';
  return `${normalized}${suffix}`;
}

function computeValidUntil(issueDateInput, certConfig) {
  const years = Math.max(1, Number(certConfig?.certificate_validity_years) || 3);
  const d = new Date(issueDateInput);
  if (isNaN(d.getTime())) return null;
  d.setFullYear(d.getFullYear() + years);
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

router.get('/certificates/verify', async (req, res) => {
  try {
    const rawCode = req.query.code || req.query.certNumber || req.query.id || '';
    const code = rawCode.toString().trim();
    if (!code) {
      return res.status(400).json({ valid: false, message: 'Certificate verification code is required.' });
    }

    const certConfig = await getPublicCertificateTemplateConfig();

    // 1. Search in public_exam_issued_certificates
    try {
      const [publicCerts] = await pool.query(`
        SELECT 
          c.id, c.certificate_number, c.candidate_name, c.candidate_email, c.pdf_url, c.created_at,
          e.id as exam_id, e.name as exam_name,
          q.name as qualification_name, q.category as qualification_category,
          r.percentage, r.score, r.passed
        FROM public_exam_issued_certificates c
        JOIN public_exams e ON c.exam_id = e.id
        LEFT JOIN qualifications q ON e.qualification_id = q.id
        LEFT JOIN public_exam_attempts a ON c.attempt_id = a.id
        LEFT JOIN public_exam_results r ON a.id = r.attempt_id
        WHERE c.certificate_number = ? OR c.id = ? OR c.attempt_id = ?
        LIMIT 1
      `, [code, code, code]);

      if (publicCerts.length > 0) {
        const c = publicCerts[0];
        const issueDate = new Date(c.created_at).toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        });
        const pct = c.percentage !== null && c.percentage !== undefined ? Number(c.percentage) : null;
        const gradeStr = pct !== null ? `Passed with Merit (${pct}%)` : 'Passed (Certified)';
        const certNum = c.certificate_number || c.id;

        return res.json({
          valid: true,
          cert_number: certNum,
          student_name: c.candidate_name,
          qualification_title: c.qualification_name || c.exam_name,
          category: c.qualification_category || 'Food Safety Standard',
          center_name: certConfig.certificate_default_center || 'GSFIN Global Examination Board',
          issuing_authority: 'Global Standards for Food Industries (GSFIN)',
          issued_at: issueDate,
          valid_until: computeValidUntil(c.created_at, certConfig),
          verify_url: buildVerifyUrl(certNum, certConfig),
          grade: gradeStr,
          pdf_url: c.pdf_url,
          config: certConfig,
          status: 'active'
        });
      }
    } catch (pubCertErr) {
      console.warn('Public exam certificate verification lookup warning:', pubCertErr.message);
    }

    // 2. Search in partner center certificates table
    try {
      const [centerCerts] = await pool.query(`
        SELECT 
          c.id, c.cert_number, c.assignment_id, c.status, c.issued_at, c.pdf_url,
          COALESCE(e.name, pe.name, 'GSFIN Certification') as exam_name,
          s.name as student_name, s.email as student_email,
          o.name as org_name
        FROM certificates c
        JOIN exam_assignments ea ON c.assignment_id = ea.id
        LEFT JOIN exams e ON ea.exam_id = e.id
        LEFT JOIN public_exams pe ON ea.exam_id = pe.id
        JOIN students s ON ea.student_id = s.id
        LEFT JOIN batches b ON ea.batch_id = b.id
        LEFT JOIN organizations o ON s.org_id = o.id
        WHERE c.cert_number = ? OR c.id = ? OR c.assignment_id = ?
        LIMIT 1
      `, [code, code, code]);

      if (centerCerts.length > 0) {
        const c = centerCerts[0];
        if (String(c.status || 'active').toLowerCase() === 'revoked') {
          return res.status(404).json({
            valid: false,
            status: 'revoked',
            message: 'This certificate credential has been revoked and is no longer valid.'
          });
        }

        const certNum = c.cert_number || c.id;
        const issueDate = new Date(c.issued_at).toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          day: 'numeric'
        });

        return res.json({
          valid: true,
          cert_number: certNum,
          student_name: c.student_name,
          qualification_title: c.exam_name,
          center_name: c.org_name || certConfig.certificate_default_center || 'Authorized Training Center',
          issuing_authority: 'Global Standards for Food Industries (GSFIN)',
          issued_at: issueDate,
          valid_until: computeValidUntil(c.issued_at, certConfig),
          verify_url: buildVerifyUrl(certNum, certConfig),
          grade: 'Passed (Certified)',
          pdf_url: c.pdf_url,
          config: certConfig,
          status: 'active'
        });
      }
    } catch (centerCertErr) {
      console.warn('Center certificate verification lookup warning:', centerCertErr.message);
    }

    // 3. Search in isolated legacy_certificates registry
    try {
      await ensureLegacyCertificatesTable();
      const [legacyCerts] = await pool.query(
        `SELECT id, certificate_id, student_name, qualification, score, center_name, issued_at, status, created_at
         FROM legacy_certificates
         WHERE certificate_id = ?
         LIMIT 1`,
        [code]
      );

      if (legacyCerts.length > 0) {
        const lc = legacyCerts[0];
        if (lc.status === 'revoked') {
          return res.status(404).json({
            valid: false,
            status: 'revoked',
            message: 'This certificate credential has been revoked and is no longer valid.'
          });
        }

        const issueDate = lc.issued_at
          ? new Date(lc.issued_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
          : 'Legacy Verified Record';
        const validUntil = lc.issued_at
          ? computeValidUntil(lc.issued_at, certConfig)
          : 'Verified (Legacy)';
        const scoreStr = lc.score !== null && lc.score !== undefined && String(lc.score).trim() !== ''
          ? `Passed (Score: ${lc.score})`
          : 'Passed (Certified)';

        const resolvedCenterName =
          certConfig.certificate_default_center ||
          (lc.center_name && lc.center_name !== 'GSFIN Legacy Registry' ? lc.center_name : 'GSFIN');

        return res.json({
          valid: true,
          cert_number: lc.certificate_id,
          student_name: lc.student_name,
          qualification_title: lc.qualification,
          center_name: resolvedCenterName,
          issuing_authority: 'Global Standards for Food Industries (GSFIN)',
          issued_at: issueDate,
          valid_until: validUntil,
          verify_url: buildVerifyUrl(lc.certificate_id, certConfig),
          grade: scoreStr,
          pdf_url: null,
          config: certConfig,
          is_legacy: true,
          status: 'active'
        });
      }
    } catch (legacyErr) {
      console.warn('Legacy certificate verification lookup warning:', legacyErr.message);
    }

    // Not found in registry
    return res.status(404).json({
      valid: false,
      message: 'Certificate credential not found. The code does not match any official record in the GSFIN verification registry.'
    });
  } catch (error) {
    console.error('Certificate verification error:', error);
    res.status(500).json({ valid: false, message: 'Server error during certificate verification.' });
  }
});

export default router;
