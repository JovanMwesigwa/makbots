import { Transform } from 'class-transformer';

/** Trims and lowercases each tool key and drops duplicates; non-arrays are left for the validators. */
export const NormalizeToolKeys = () =>
  Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.map((v) =>
              typeof v === 'string' ? v.trim().toLowerCase() : v,
            ),
          ),
        ]
      : value,
  );
