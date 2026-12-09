import QRCode from 'qrcode';
import { CERTIFICATE_LAYOUT } from '../config/certificate-layout.js';

export class QrService {
  /**
   * Build the canonical public verification URL for a certificate number.
   * @param {string} certificateNumber
   * @returns {string}
   */
  static getVerificationUrl(certificateNumber) {
    const base = (process.env.CERT_VERIFY_BASE_URL || CERTIFICATE_LAYOUT.verifyBaseUrl).replace(/\/+$/, '');
    return `${base}/${encodeURIComponent(String(certificateNumber || '').trim())}`;
  }

  /**
   * Generate a high-resolution PNG Buffer for embedding into PDFs.
   * @param {string} url
   * @returns {Promise<Buffer>}
   */
  static async generateQrPngBuffer(url) {
    return QRCode.toBuffer(url, {
      type: 'png',
      width: 360,
      margin: 0,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
    });
  }
}

