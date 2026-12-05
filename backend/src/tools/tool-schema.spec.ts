import { objectSchema } from './tool-schema.js';

describe('objectSchema', () => {
  const schema = objectSchema<{ ids: string[]; limit?: number }>(
    {
      ids: {
        type: 'array',
        description: 'ids',
        items: { type: 'string', maxLength: 5 },
        minItems: 1,
      },
      limit: { type: 'integer', description: 'how many' },
    },
    ['ids'],
  );
  const validate = (value: unknown) =>
    schema['~standard'].validate(value) as {
      value?: unknown;
      issues?: { message: string }[];
    };

  it('gives the model its JSON Schema', () => {
    expect(
      schema['~standard'].jsonSchema.input({ target: 'draft-07' }),
    ).toEqual({
      type: 'object',
      properties: expect.objectContaining({ ids: expect.any(Object) }),
      required: ['ids'],
      additionalProperties: false,
    });
  });

  it('keeps valid arguments and drops unknown ones', () => {
    expect(validate({ ids: ['eth'], limit: 3, extra: true })).toEqual({
      value: { ids: ['eth'], limit: 3 },
    });
  });

  it('explains what is wrong', () => {
    expect(validate({}).issues?.[0].message).toBe('ids is required');
    expect(validate({ ids: [] }).issues?.[0].message).toContain('at least 1');
    expect(validate({ ids: ['toolong'] }).issues?.[0].message).toContain(
      'at most 5',
    );
    expect(validate({ ids: ['a'], limit: 1.5 }).issues?.[0].message).toContain(
      'whole number',
    );
    expect(validate('x').issues?.[0].message).toBe(
      'Arguments must be an object',
    );
  });
});
