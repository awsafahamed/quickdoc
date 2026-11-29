'use client';
import { Select } from './ui';

import { useEffect, useState, useId } from 'react';

/** Country calling codes, most common for QuickDoc customers first (Sri Lankans at home and abroad). */
const COUNTRIES: { code: string; dial: string; flag: string; name: string }[] = [
  { code: 'LK', dial: '94', flag: '🇱🇰', name: 'Sri Lanka' },
  { code: 'AE', dial: '971', flag: '🇦🇪', name: 'United Arab Emirates' },
  { code: 'SA', dial: '966', flag: '🇸🇦', name: 'Saudi Arabia' },
  { code: 'QA', dial: '974', flag: '🇶🇦', name: 'Qatar' },
  { code: 'KW', dial: '965', flag: '🇰🇼', name: 'Kuwait' },
  { code: 'OM', dial: '968', flag: '🇴🇲', name: 'Oman' },
  { code: 'BH', dial: '973', flag: '🇧🇭', name: 'Bahrain' },
  { code: 'IN', dial: '91', flag: '🇮🇳', name: 'India' },
  { code: 'MV', dial: '960', flag: '🇲🇻', name: 'Maldives' },
  { code: 'GB', dial: '44', flag: '🇬🇧', name: 'United Kingdom' },
  { code: 'US', dial: '1', flag: '🇺🇸', name: 'United States / Canada' },
  { code: 'AU', dial: '61', flag: '🇦🇺', name: 'Australia' },
  { code: 'NZ', dial: '64', flag: '🇳🇿', name: 'New Zealand' },
  { code: 'SG', dial: '65', flag: '🇸🇬', name: 'Singapore' },
  { code: 'MY', dial: '60', flag: '🇲🇾', name: 'Malaysia' },
  { code: 'JP', dial: '81', flag: '🇯🇵', name: 'Japan' },
  { code: 'KR', dial: '82', flag: '🇰🇷', name: 'South Korea' },
  { code: 'CN', dial: '86', flag: '🇨🇳', name: 'China' },
  { code: 'DE', dial: '49', flag: '🇩🇪', name: 'Germany' },
  { code: 'FR', dial: '33', flag: '🇫🇷', name: 'France' },
  { code: 'IT', dial: '39', flag: '🇮🇹', name: 'Italy' },
  { code: 'CH', dial: '41', flag: '🇨🇭', name: 'Switzerland' },
  { code: 'NL', dial: '31', flag: '🇳🇱', name: 'Netherlands' },
  { code: 'SE', dial: '46', flag: '🇸🇪', name: 'Sweden' },
  { code: 'NO', dial: '47', flag: '🇳🇴', name: 'Norway' },
  { code: 'IL', dial: '972', flag: '🇮🇱', name: 'Israel' },
  { code: 'CY', dial: '357', flag: '🇨🇾', name: 'Cyprus' },
  { code: 'JO', dial: '962', flag: '🇯🇴', name: 'Jordan' },
  { code: 'LB', dial: '961', flag: '🇱🇧', name: 'Lebanon' },
  { code: 'PK', dial: '92', flag: '🇵🇰', name: 'Pakistan' },
  { code: 'BD', dial: '880', flag: '🇧🇩', name: 'Bangladesh' },
  { code: 'NP', dial: '977', flag: '🇳🇵', name: 'Nepal' },
  { code: 'ZA', dial: '27', flag: '🇿🇦', name: 'South Africa' },
];

/** Accepts any international number in E.164 form (+ country code + number, up to 15 digits). */
export function isInternationalPhone(value: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(value);
}

function split(value: string): { country: string; national: string } {
  const digits = value.replace(/^\+/, '');
  const match = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((country) => digits.startsWith(country.dial));
  return match ? { country: match.code, national: digits.slice(match.dial.length) } : { country: 'LK', national: '' };
}

/** Country picker plus local number; reports the full international number (e.g. +971501234567). */
export function PhoneInput({ value, onChange, label = 'Phone number', id: givenId }: { value: string; onChange: (value: string) => void; label?: string; id?: string }) {
  const autoId = useId();
  const id = givenId ?? autoId;
  const [country, setCountry] = useState(() => split(value).country);
  const [national, setNational] = useState(() => split(value).national);
  const dial = COUNTRIES.find((item) => item.code === country)?.dial ?? '94';

  // Keep in sync when the value is loaded later (for example from the profile).
  useEffect(() => {
    if (value && value !== `+${dial}${national}`) {
      const next = split(value);
      setCountry(next.country);
      setNational(next.national);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const emit = (nextDial: string, nextNational: string) => onChange(nextNational ? `+${nextDial}${nextNational}` : '');

  return (
    <div className="field-label">
      <label htmlFor={id}>{label}</label>
      <div className="phone-field phone-field--intl">
        <Select compact searchable label="Country" ariaLabel="Country code" value={country} display={`${COUNTRIES.find((item) => item.code === country)?.flag ?? ''} +${dial}`} onChange={(code) => {
          const next = COUNTRIES.find((item) => item.code === code)!;
          setCountry(next.code);
          emit(next.dial, national);
        }} options={COUNTRIES.map((item) => ({ value: item.code, label: `${item.flag} ${item.name}`, hint: `+${item.dial}` }))} />
        <input id={id} type="tel" inputMode="tel" autoComplete="tel-national" value={national} placeholder={country === 'LK' ? '77 123 4567' : 'Mobile number'} onChange={(event) => {
          // Drop the leading trunk 0 people type out of habit (077… → 77…).
          const next = event.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 15 - dial.length);
          setNational(next);
          emit(dial, next);
        }} />
      </div>
    </div>
  );
}
