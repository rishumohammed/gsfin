/**
 * Central coordinate, typography, and color configuration for the GSFIN A4 Portrait
 * Certificate Master PDF (595.5 x 842.25 pt).
 * Coordinates are in PDF points from the bottom-left origin (0, 0).
 */
export const CERTIFICATE_LAYOUT = {
  page: {
    width: 595.5,
    height: 842.25,
  },
  masterTemplateRelativePath: 'assets/templates/gsfin-certificate-master.pdf',
  ribbonMaskRelativePath: 'assets/templates/ribbon-mask.png',
  defaultAccentColor: '#8DC63F',
  verifyBaseUrl: 'https://www.gsfin.uk/verify',

  fields: {
    studentName: {
      x: 84.64,
      y: 508.38,
      maxWidth: 380,
      fontSize: 21.6,
      minFontSize: 12,
      letterSpacing: 2.6,
      uppercase: true,
      font: 'serifBold',
      color: [0.06, 0.09, 0.16], // #0F172A
    },
    qualificationPrefix: {
      x: 84.64,
      y: 428.01,
      maxWidth: 375,
      fontSize: 22.0,
      minFontSize: 13,
      font: 'sansBold',
      color: [0.06, 0.09, 0.16],
    },
    qualificationTitle: {
      x: 84.64,
      y: 398.00,
      maxWidth: 375,
      fontSize: 21.0,
      minFontSize: 12,
      font: 'sansBold',
      color: [0.89, 0.106, 0.137], // #E31B23 (GSFIN Red)
    },
    qualificationSubtitle: {
      x: 84.72,
      y: 375.26,
      maxWidth: 375,
      fontSize: 16.0,
      minFontSize: 10.5,
      font: 'sansRegular',
      color: [0.15, 0.18, 0.24],
    },
    qualificationNumberValue: {
      x: 197.0,
      y: 311.16,
      maxWidth: 260,
      fontSize: 11.34,
      minFontSize: 8.5,
      font: 'sansRegular',
      color: [0.06, 0.09, 0.16],
    },
    awardDateValue: {
      x: 197.0,
      y: 297.24,
      maxWidth: 260,
      fontSize: 11.34,
      minFontSize: 8.5,
      font: 'sansRegular',
      color: [0.06, 0.09, 0.16],
    },
    certificateNumberValue: {
      x: 197.0,
      y: 282.23,
      maxWidth: 260,
      fontSize: 11.34,
      minFontSize: 8.5,
      font: 'sansRegular',
      color: [0.06, 0.09, 0.16],
    },
    achievement: {
      x: 82.39,
      y: 223.75,
      maxWidth: 320,
      fontSize: 24.5,
      minFontSize: 15,
      uppercase: true,
      font: 'sansBold',
      color: [0.06, 0.09, 0.16],
    },
    cpdPoints: {
      centerX: 489.7,
      y: 243.5,
      maxWidth: 54,
      fontSize: 30.0,
      minFontSize: 18,
      font: 'sansBold',
      color: [0.06, 0.09, 0.16],
    },
  },

  qrCode: {
    x: 235.13,
    y: 40.01,
    width: 53.27,
    height: 53.27,
  },
};

