export interface CountryPhoneSpec {
  code: string;
  label: string;
  dialCode: string;
  placeholder: string;
  localHint: string;
}

export const SUPPORTED_PHONE_COUNTRIES: Record<string, CountryPhoneSpec> = {
  KE: {
    code: 'KE',
    label: 'Kenya (KE)',
    dialCode: '254',
    placeholder: '0712 345 678 or +254712345678',
    localHint: 'Kenyan mobile (e.g. 0712345678, 0112345678) or +254 format',
  },
  UG: {
    code: 'UG',
    label: 'Uganda (UG)',
    dialCode: '256',
    placeholder: '0772 123 456 or +256772123456',
    localHint: 'Ugandan mobile (e.g. 0772123456) or +256 format',
  },
  TZ: {
    code: 'TZ',
    label: 'Tanzania (TZ)',
    dialCode: '255',
    placeholder: '0712 345 678 or +255712345678',
    localHint: 'Tanzanian mobile (e.g. 0712345678) or +255 format',
  },
  RW: {
    code: 'RW',
    label: 'Rwanda (RW)',
    dialCode: '250',
    placeholder: '0788 123 456 or +250788123456',
    localHint: 'Rwandan mobile (e.g. 0788123456) or +250 format',
  },
  NG: {
    code: 'NG',
    label: 'Nigeria (NG)',
    dialCode: '234',
    placeholder: '0803 123 4567 or +2348031234567',
    localHint: 'Nigerian mobile (e.g. 08031234567) or +234 format',
  },
  GH: {
    code: 'GH',
    label: 'Ghana (GH)',
    dialCode: '233',
    placeholder: '024 123 4567 or +233241234567',
    localHint: 'Ghanaian mobile (e.g. 0241234567) or +233 format',
  },
  ZA: {
    code: 'ZA',
    label: 'South Africa (ZA)',
    dialCode: '27',
    placeholder: '082 123 4567 or +27821234567',
    localHint: 'South African mobile (e.g. 0821234567) or +27 format',
  },
  GB: {
    code: 'GB',
    label: 'United Kingdom (GB)',
    dialCode: '44',
    placeholder: '07700 900123 or +447700900123',
    localHint: 'UK mobile (e.g. 07700900123) or +44 format',
  },
  US: {
    code: 'US',
    label: 'United States (US)',
    dialCode: '1',
    placeholder: '415 555 2671 or +14155552671',
    localHint: '10-digit US number or +1 format',
  },
  OTHER: {
    code: 'OTHER',
    label: 'Other International',
    dialCode: '',
    placeholder: '+4915112345678',
    localHint: 'International format starting with + and country code',
  },
};

// Unassigned or invalid ITU-T E.164 country calling code prefixes
const INVALID_COUNTRY_CODE_PREFIXES = [
  '0',
  '210',
  '214',
  '215',
  '217',
  '219',
  '259',
  '28',
  '292',
  '293',
  '294',
  '295',
  '296',
  '89',
  '969',
  '978',
  '990',
  '997',
  '999',
];

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  error: string | null;
}

function stripPhoneFormatting(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (!/^[+0-9\s().-]+$/.test(trimmed)) {
    return null;
  }
  const hasPlus = trimmed.startsWith('+');
  // Reject '+' appearing anywhere after the first character
  if (trimmed.slice(1).includes('+')) {
    return null;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  return hasPlus ? `+${digits}` : digits;
}

function validateE164Structure(e164: string): string | null {
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
    return 'Enter a valid international E.164 phone number (e.g., +254712345678).';
  }
  const digits = e164.slice(1);
  for (const invalidPrefix of INVALID_COUNTRY_CODE_PREFIXES) {
    if (digits.startsWith(invalidPrefix)) {
      return `Unsupported or invalid country calling code (+${invalidPrefix}).`;
    }
  }
  if (digits.startsWith('254')) {
    if (digits.startsWith('2540')) {
      return 'Remove the leading 0 after +254 (use +254712345678 or 0712345678).';
    }
    const subscriber = digits.slice(3);
    if (!/^([17]\d{8}|[2-6]\d{6,8})$/.test(subscriber)) {
      return 'Enter a valid Kenyan phone number (e.g., 0712345678, 0112345678, or +254712345678).';
    }
  }
  return null;
}

function normalizeLocalByCountry(digits: string, countryCode: string): NormalizedPhoneResult {
  const cc = (countryCode || 'KE').trim().toUpperCase();

  if (cc === 'KE') {
    if (/^0[17]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+254${digits.slice(1)}`, error: null };
    }
    if (/^254[17]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    if (digits.startsWith('2540')) {
      return {
        valid: false,
        e164: '',
        error: 'Remove the extra 0 after 254 (use 0712345678 or +254712345678).',
      };
    }
    if (/^020\d{7}$/.test(digits) || /^0[4-6]\d{7}$/.test(digits)) {
      return { valid: true, e164: `+254${digits.slice(1)}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Kenyan phone number (e.g., 0712345678, 0112345678, or +254712345678).',
    };
  }

  if (cc === 'UG') {
    if (/^07\d{8}$/.test(digits) || /^0[34]\d{7,8}$/.test(digits)) {
      return { valid: true, e164: `+256${digits.slice(1)}`, error: null };
    }
    if (/^256(7\d{8}|[34]\d{7,8})$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Ugandan phone number (e.g., 0772123456 or +256772123456).',
    };
  }

  if (cc === 'TZ') {
    if (/^0[67]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+255${digits.slice(1)}`, error: null };
    }
    if (/^255[67]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Tanzanian phone number (e.g., 0712345678 or +255712345678).',
    };
  }

  if (cc === 'RW') {
    if (/^07\d{8}$/.test(digits)) {
      return { valid: true, e164: `+250${digits.slice(1)}`, error: null };
    }
    if (/^2507\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Rwandan phone number (e.g., 0788123456 or +250788123456).',
    };
  }

  if (cc === 'NG') {
    if (/^0[789][01]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+234${digits.slice(1)}`, error: null };
    }
    if (/^234[789][01]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Nigerian phone number (e.g., 08031234567 or +2348031234567).',
    };
  }

  if (cc === 'GH') {
    if (/^0[235]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+233${digits.slice(1)}`, error: null };
    }
    if (/^233[235]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid Ghanaian phone number (e.g., 0241234567 or +233241234567).',
    };
  }

  if (cc === 'ZA') {
    if (/^0[678]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+27${digits.slice(1)}`, error: null };
    }
    if (/^27[678]\d{8}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid South African phone number (e.g., 0821234567 or +27821234567).',
    };
  }

  if (cc === 'GB') {
    if (/^07\d{9}$/.test(digits)) {
      return { valid: true, e164: `+44${digits.slice(1)}`, error: null };
    }
    if (/^447\d{9}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid UK phone number (e.g., 07700900123 or +447700900123).',
    };
  }

  if (cc === 'US') {
    if (/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
      return { valid: true, e164: `+1${digits}`, error: null };
    }
    if (/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
      return { valid: true, e164: `+${digits}`, error: null };
    }
    return {
      valid: false,
      e164: '',
      error: 'Enter a valid 10-digit US phone number or +1 international number.',
    };
  }

  return {
    valid: false,
    e164: '',
    error: 'Include the international country code starting with + (e.g., +254712345678).',
  };
}

export function normalizeAndValidatePhone(
  raw: string,
  countryCode = 'KE'
): NormalizedPhoneResult {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { valid: false, e164: '', error: 'Phone number is required.' };
  }

  const stripped = stripPhoneFormatting(trimmed);
  if (!stripped) {
    return {
      valid: false,
      e164: '',
      error: 'Phone number contains invalid characters. Use digits and optional + prefix.',
    };
  }

  if (stripped.startsWith('+')) {
    const structErr = validateE164Structure(stripped);
    if (structErr) {
      return { valid: false, e164: '', error: structErr };
    }
    return { valid: true, e164: stripped, error: null };
  }

  return normalizeLocalByCountry(stripped, countryCode);
}

export function normalizePhoneToE164(raw: string, countryCode = 'KE'): string {
  const result = normalizeAndValidatePhone(raw, countryCode);
  if (!result.valid) {
    throw new Error(result.error || 'Invalid phone number.');
  }
  return result.e164;
}

export function validatePhoneNumberWithCountry(
  raw: string,
  countryCode = 'KE'
): string | null {
  const result = normalizeAndValidatePhone(raw, countryCode);
  return result.valid ? null : result.error;
}

export function detectCountryCodeFromPhone(raw: string): string | null {
  const cleaned = String(raw || '').trim().replace(/[\s()-]/g, '');
  if (!cleaned.startsWith('+')) return null;
  if (cleaned.startsWith('+254')) return 'KE';
  if (cleaned.startsWith('+256')) return 'UG';
  if (cleaned.startsWith('+255')) return 'TZ';
  if (cleaned.startsWith('+250')) return 'RW';
  if (cleaned.startsWith('+234')) return 'NG';
  if (cleaned.startsWith('+233')) return 'GH';
  if (cleaned.startsWith('+27')) return 'ZA';
  if (cleaned.startsWith('+44')) return 'GB';
  if (cleaned.startsWith('+1') && cleaned.length === 12) return 'US';
  return null;
}
