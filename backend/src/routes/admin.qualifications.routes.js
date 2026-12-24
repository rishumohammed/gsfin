import express from 'express';
import { pool } from '../db/connection.js';
import { authenticateJWT, authorizeRoles } from '../middleware/auth.js';
import { ensureQualificationsTable } from '../services/qualification-seeder.service.js';
import { normalizeHexColor } from '../services/certificate.service.js';

const router = express.Router();

router.use(authenticateJWT);
router.use(authorizeRoles('super_admin', 'main_admin', 'admin', 'sub_admin'));

// Helper to safely serialize array/object fields to JSON string for MySQL
const stringifyJson = (val) => {
  if (val === undefined || val === null) return JSON.stringify([]);
  if (typeof val === 'string') return val;
  return JSON.stringify(val);
};

// Helper to parse JSON fields safely
const parseJsonField = (val) => {
  if (!val) return [];
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch (e) {
    return [];
  }
};

// GET /api/admin/qualifications - List all qualifications
router.get('/', async (req, res) => {
  try {
    await ensureQualificationsTable();
    const [rows] = await pool.query(
      'SELECT * FROM qualifications WHERE deleted_at IS NULL ORDER BY order_index ASC, id DESC'
    );

    const formatted = rows.map((q) => ({
      ...q,
      prerequisites: parseJsonField(q.prerequisites),
      key_modules: parseJsonField(q.key_modules),
      who_should_attend: parseJsonField(q.who_should_attend),
      benefits: parseJsonField(q.benefits),
      is_active: Boolean(q.is_active)
    }));

    res.json(formatted);
  } catch (error) {
    console.error('Error fetching admin qualifications:', error);
    res.status(500).json({ error: 'Server error fetching qualifications' });
  }
});

// GET /api/admin/qualifications/:id - Get single qualification
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.query(
      'SELECT * FROM qualifications WHERE id = ? AND deleted_at IS NULL',
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Qualification not found' });
    }

    const q = rows[0];
    res.json({
      ...q,
      prerequisites: parseJsonField(q.prerequisites),
      key_modules: parseJsonField(q.key_modules),
      who_should_attend: parseJsonField(q.who_should_attend),
      benefits: parseJsonField(q.benefits),
      is_active: Boolean(q.is_active)
    });
  } catch (error) {
    console.error('Error fetching qualification by id:', error);
    res.status(500).json({ error: 'Server error fetching qualification' });
  }
});

// POST /api/admin/qualifications - Create a qualification
router.post('/', async (req, res) => {
  const {
    slug,
    name,
    subtitle,
    short_description,
    full_description,
    category,
    level,
    duration,
    assessment_type,
    validity,
    prerequisites,
    key_modules,
    who_should_attend,
    benefits,
    badge_tag,
    image_url,
    icon_name,
    order_index,
    is_active,
    qualification_number,
    cpd_points,
    certificate_accent_color
  } = req.body;

  if (!name || !slug) {
    return res.status(400).json({ error: 'Qualification name and slug are required' });
  }

  const parsedCpd = cpd_points !== undefined && cpd_points !== '' && cpd_points !== null
    ? Math.max(0, parseInt(cpd_points, 10) || 0)
    : 18;
  const normalizedColor = normalizeHexColor(certificate_accent_color);

  try {
    // Check if slug exists
    const [existing] = await pool.query(
      'SELECT id FROM qualifications WHERE slug = ? AND deleted_at IS NULL',
      [slug]
    );

    if (existing.length > 0) {
      return res.status(400).json({ error: 'A qualification with this slug already exists' });
    }

    const [result] = await pool.query(
      `INSERT INTO qualifications (
        slug, name, subtitle, short_description, full_description,
        category, level, duration, assessment_type, validity,
        prerequisites, key_modules, who_should_attend, benefits,
        badge_tag, image_url, icon_name, order_index, is_active,
        qualification_number, cpd_points, certificate_accent_color
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        name.trim(),
        subtitle || '',
        short_description || '',
        full_description || '',
        category || 'Food Safety',
        level || 'Advanced',
        duration || '',
        assessment_type || 'Online Examination',
        validity || 'Lifetime',
        stringifyJson(prerequisites),
        stringifyJson(key_modules),
        stringifyJson(who_should_attend),
        stringifyJson(benefits),
        badge_tag || '',
        image_url || '',
        icon_name || 'mdi-certificate',
        order_index ?? 0,
        is_active ?? true,
        qualification_number ? String(qualification_number).trim() : null,
        parsedCpd,
        normalizedColor
      ]
    );

    const qualId = String(result.insertId);
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const examId = `exam-${cleanSlug}`;

    // Auto-create corresponding certification exam in public_exams (1-to-1 mapping)
    try {
      await pool.query(`
        INSERT IGNORE INTO public_exams (
          id, name, qualification_id, description, duration_minutes,
          total_questions, total_marks, passing_marks, pass_percentage,
          difficulty_level, status, slug, enable_certificate, enable_proctoring,
          qualification_number, qualification_subtitle, cpd_points, certificate_accent_color
        ) VALUES (?, ?, ?, ?, 60, 10, 10, 5, 50, 'Medium', 'draft', ?, 1, 1, ?, ?, ?, ?)
      `, [
        examId,
        name.trim(),
        qualId,
        short_description || subtitle || '',
        cleanSlug,
        qualification_number ? String(qualification_number).trim() : null,
        subtitle || null,
        parsedCpd,
        normalizedColor
      ]);
    } catch (examErr) {
      console.warn('Auto-create exam for qualification warning:', examErr.message);
    }

    try {
      await pool.query(`
        INSERT IGNORE INTO exams (
          id, name, description, duration_minutes, max_attempts, status,
          qualification_number, qualification_subtitle, cpd_points, certificate_accent_color
        ) VALUES (?, ?, ?, 60, 1, 'active', ?, ?, ?, ?)
      `, [
        examId,
        name.trim(),
        short_description || subtitle || '',
        qualification_number ? String(qualification_number).trim() : null,
        subtitle || null,
        parsedCpd,
        normalizedColor
      ]);
    } catch (_) {}

    res.status(201).json({ id: result.insertId, exam_id: examId, message: 'Qualification and certification exam created successfully' });
  } catch (error) {
    console.error('Error creating qualification:', error);
    res.status(500).json({ error: 'Server error creating qualification' });
  }
});

// PUT /api/admin/qualifications/:id - Update a qualification
router.put('/:id', async (req, res) => {
  const { id } = req.params;
  const {
    slug,
    name,
    subtitle,
    short_description,
    full_description,
    category,
    level,
    duration,
    assessment_type,
    validity,
    prerequisites,
    key_modules,
    who_should_attend,
    benefits,
    badge_tag,
    image_url,
    icon_name,
    order_index,
    is_active,
    qualification_number,
    cpd_points,
    certificate_accent_color
  } = req.body;

  if (!name || !slug) {
    return res.status(400).json({ error: 'Qualification name and slug are required' });
  }

  const parsedCpd = cpd_points !== undefined && cpd_points !== '' && cpd_points !== null
    ? Math.max(0, parseInt(cpd_points, 10) || 0)
    : 18;
  const normalizedColor = normalizeHexColor(certificate_accent_color);
  const cleanQualNum = qualification_number ? String(qualification_number).trim() : null;

  try {
    // Check if slug is used by another ID
    const [existing] = await pool.query(
      'SELECT id FROM qualifications WHERE slug = ? AND id != ? AND deleted_at IS NULL',
      [slug, id]
    );

    if (existing.length > 0) {
      return res.status(400).json({ error: 'A qualification with this slug already exists' });
    }

    await pool.query(
      `UPDATE qualifications SET
        slug = ?,
        name = ?,
        subtitle = ?,
        short_description = ?,
        full_description = ?,
        category = ?,
        level = ?,
        duration = ?,
        assessment_type = ?,
        validity = ?,
        prerequisites = ?,
        key_modules = ?,
        who_should_attend = ?,
        benefits = ?,
        badge_tag = ?,
        image_url = ?,
        icon_name = ?,
        order_index = ?,
        is_active = ?,
        qualification_number = ?,
        cpd_points = ?,
        certificate_accent_color = ?,
        updated_at = NOW()
      WHERE id = ? AND deleted_at IS NULL`,
      [
        slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        name.trim(),
        subtitle || '',
        short_description || '',
        full_description || '',
        category || 'Food Safety',
        level || 'Advanced',
        duration || '',
        assessment_type || 'Online Examination',
        validity || 'Lifetime',
        stringifyJson(prerequisites),
        stringifyJson(key_modules),
        stringifyJson(who_should_attend),
        stringifyJson(benefits),
        badge_tag || '',
        image_url || '',
        icon_name || 'mdi-certificate',
        order_index ?? 0,
        is_active ?? true,
        cleanQualNum,
        parsedCpd,
        normalizedColor,
        id
      ]
    );

    // Sync exam metadata in public_exams & exams (1-to-1 mapping)
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    try {
      await pool.query(
        `UPDATE public_exams
         SET name = ?, slug = ?, qualification_number = ?, qualification_subtitle = COALESCE(NULLIF(?, ''), qualification_subtitle), cpd_points = ?, certificate_accent_color = ?
         WHERE qualification_id = ?`,
        [name.trim(), cleanSlug, cleanQualNum, subtitle || '', parsedCpd, normalizedColor, id]
      );
    } catch (e) {
      console.warn('Sync exam for qualification warning:', e.message);
    }

    try {
      await pool.query(
        `UPDATE exams
         SET qualification_number = ?, qualification_subtitle = COALESCE(NULLIF(?, ''), qualification_subtitle), cpd_points = ?, certificate_accent_color = ?
         WHERE id = ? OR LOWER(TRIM(name)) = LOWER(TRIM(?))`,
        [cleanQualNum, subtitle || '', parsedCpd, normalizedColor, `exam-${cleanSlug}`, name.trim()]
      );
    } catch (_) {}

    // Propagate updated CPD points & ribbon color to issued certificate records and invalidate cached PDFs
    try {
      await pool.query(
        `UPDATE certificates c
         JOIN exam_assignments ea ON c.assignment_id = ea.id
         LEFT JOIN exams e ON ea.exam_id = e.id
         LEFT JOIN public_exams pe ON ea.exam_id = pe.id
         SET c.cpd_points = ?, c.certificate_accent_color = ?, c.qualification_number = ?, c.pdf_url = NULL
         WHERE pe.qualification_id = ? OR ea.exam_id = ? OR LOWER(TRIM(COALESCE(e.name, pe.name, ''))) = LOWER(TRIM(?))`,
        [parsedCpd, normalizedColor, cleanQualNum, id, `exam-${cleanSlug}`, name.trim()]
      );
    } catch (_) {}
    try {
      await pool.query(
        `UPDATE public_exam_issued_certificates pc
         JOIN public_exams pe ON pc.exam_id = pe.id
         SET pc.cpd_points = ?, pc.certificate_accent_color = ?, pc.qualification_number = ?, pc.pdf_url = NULL
         WHERE pe.qualification_id = ? OR pe.id = ?`,
        [parsedCpd, normalizedColor, cleanQualNum, id, `exam-${cleanSlug}`]
      );
    } catch (_) {}

    res.json({ message: 'Qualification updated successfully' });
  } catch (error) {
    console.error('Error updating qualification:', error);
    res.status(500).json({ error: 'Server error updating qualification' });
  }
});

// PATCH /api/admin/qualifications/:id/toggle-active - Toggle is_active status
router.patch('/:id/toggle-active', async (req, res) => {
  const { id } = req.params;
  try {
    await pool.query(
      'UPDATE qualifications SET is_active = NOT is_active, updated_at = NOW() WHERE id = ? AND deleted_at IS NULL',
      [id]
    );
    res.json({ message: 'Qualification status updated successfully' });
  } catch (error) {
    console.error('Error toggling qualification status:', error);
    res.status(500).json({ error: 'Server error updating status' });
  }
});

// DELETE /api/admin/qualifications/:id - Soft delete qualification
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    await pool.query(
      'UPDATE qualifications SET deleted_at = NOW() WHERE id = ?',
      [id]
    );
    res.json({ message: 'Qualification deleted successfully' });
  } catch (error) {
    console.error('Error deleting qualification:', error);
    res.status(500).json({ error: 'Server error deleting qualification' });
  }
});

export default router;
