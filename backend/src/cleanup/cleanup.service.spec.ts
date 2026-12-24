import { chatKeepDays, DEFAULT_KEEP_DAYS } from './cleanup.service.js';

describe('chatKeepDays', () => {
  const before = process.env.CHAT_KEEP_DAYS;
  afterEach(() => {
    if (before === undefined) delete process.env.CHAT_KEEP_DAYS;
    else process.env.CHAT_KEEP_DAYS = before;
  });

  it('reads CHAT_KEEP_DAYS', () => {
    process.env.CHAT_KEEP_DAYS = '90';
    expect(chatKeepDays()).toBe(90);
    process.env.CHAT_KEEP_DAYS = '0.5';
    expect(chatKeepDays()).toBe(0.5);
  });

  it('keeps the default when unset or not a positive number', () => {
    for (const value of [undefined, '', 'abc', '0', '-3']) {
      if (value === undefined) delete process.env.CHAT_KEEP_DAYS;
      else process.env.CHAT_KEEP_DAYS = value;
      expect(chatKeepDays()).toBe(DEFAULT_KEEP_DAYS);
    }
    expect(DEFAULT_KEEP_DAYS).toBe(1);
  });
});
