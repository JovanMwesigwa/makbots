import type { AiSchema } from '@nestjs/ai';

/** One argument of a tool. */
export type ToolProp =
  | {
      type: 'string';
      description: string;
      enum?: readonly string[];
      maxLength?: number;
    }
  | { type: 'number' | 'integer' | 'boolean'; description: string }
  | {
      type: 'array';
      description: string;
      items: { type: 'string'; maxLength?: number } | ObjectItem;
      minItems?: number;
      maxItems?: number;
    };

/** A list item made of text fields, e.g. a time offered ({ start, end, note }). */
export type ObjectItem = {
  type: 'object';
  properties: Record<
    string,
    { type: 'string'; description: string; maxLength?: number }
  >;
  required: readonly string[];
  additionalProperties: false;
};

/** An object item's fields, checked (unknown ones dropped), or why not. */
function checkItem(
  item: ObjectItem,
  value: unknown,
): Record<string, string> | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return 'must be a list of objects';
  const input = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [key, field] of Object.entries(item.properties)) {
    const v = input[key];
    if (v === undefined || v === null) {
      if (item.required.includes(key)) return `items need ${key}`;
      continue;
    }
    if (typeof v !== 'string') return `${key} must be a string`;
    if (field.maxLength && v.length > field.maxLength)
      return `${key} must be at most ${field.maxLength} characters`;
    out[key] = v;
  }
  return out;
}

type Issue = { message: string; path?: PropertyKey[] };

function check(
  name: string,
  prop: ToolProp,
  value: unknown,
): Issue[] | { value: unknown } {
  const at = (message: string): Issue[] => [{ message, path: [name] }];
  switch (prop.type) {
    case 'string':
      if (typeof value !== 'string') return at(`${name} must be a string`);
      if (prop.maxLength && value.length > prop.maxLength)
        return at(`${name} must be at most ${prop.maxLength} characters`);
      if (prop.enum && !prop.enum.includes(value))
        return at(`${name} must be one of: ${prop.enum.join(', ')}`);
      return [];
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value))
        return at(`${name} must be a number`);
      if (prop.type === 'integer' && !Number.isInteger(value))
        return at(`${name} must be a whole number`);
      return [];
    case 'boolean':
      return typeof value === 'boolean'
        ? []
        : at(`${name} must be true or false`);
    case 'array': {
      if (!Array.isArray(value)) return at(`${name} must be a list`);
      if (prop.minItems && value.length < prop.minItems)
        return at(`${name} needs at least ${prop.minItems} item(s)`);
      if (prop.maxItems && value.length > prop.maxItems)
        return at(`${name} takes at most ${prop.maxItems} items`);
      const items = prop.items;
      if (items.type === 'object') {
        const out: Record<string, string>[] = [];
        for (const v of value) {
          const checked = checkItem(items, v);
          if (typeof checked === 'string') return at(`${name}: ${checked}`);
          out.push(checked);
        }
        return { value: out };
      }
      const max = items.maxLength;
      return value.some(
        (v) => typeof v !== 'string' || (max !== undefined && v.length > max),
      )
        ? at(
            `${name} must be a list of strings${max ? ` of at most ${max} characters` : ''}`,
          )
        : [];
    }
  }
}

/**
 * A tool's arguments as an object schema: a Standard Schema that also gives
 * its JSON Schema (`~standard.jsonSchema`), which is what `@AgentFunction()`
 * needs (https://docs.nestjs.com/ai/tools). Written here rather than with a
 * schema library: the backend validates with class-validator, and tool
 * arguments are a handful of flat fields. Unknown fields are dropped.
 */
export function objectSchema<T extends Record<string, unknown>>(
  properties: Record<keyof T & string, ToolProp>,
  required: readonly (keyof T & string)[],
): AiSchema<T> {
  const json = {
    type: 'object',
    properties,
    required: [...required],
    additionalProperties: false,
  };
  return {
    '~standard': {
      version: 1,
      vendor: 'makbots',
      validate: (value: unknown) => {
        if (
          typeof value !== 'object' ||
          value === null ||
          Array.isArray(value)
        ) {
          return { issues: [{ message: 'Arguments must be an object' }] };
        }
        const input = value as Record<string, unknown>;
        const issues: Issue[] = [];
        const out: Record<string, unknown> = {};
        for (const [name, prop] of Object.entries(properties) as [
          string,
          ToolProp,
        ][]) {
          const v = input[name];
          if (v === undefined || v === null) {
            if (required.includes(name as keyof T & string))
              issues.push({ message: `${name} is required`, path: [name] });
            continue;
          }
          const found = check(name, prop, v);
          if (!Array.isArray(found)) out[name] = found.value;
          else if (found.length) issues.push(...found);
          else out[name] = v;
        }
        return issues.length ? { issues } : { value: out as T };
      },
      jsonSchema: { input: () => json, output: () => json },
    },
  };
}
