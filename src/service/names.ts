export const MAX_MACHINE_TEXT = 60;

const FORBIDDEN = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u;

export const machineText = (value: unknown, allowEmpty: boolean): string | undefined => {
  if (typeof value !== 'string' || value.length > MAX_MACHINE_TEXT || FORBIDDEN.test(value)) return undefined;
  const trimmed = value.replace(/^ +| +$/g, '');
  return trimmed === '' && !allowEmpty ? undefined : trimmed;
};

export const isMachineText = (value: unknown, allowEmpty: boolean): value is string => machineText(value, allowEmpty) !== undefined;
