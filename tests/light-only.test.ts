import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { CHAT_THEMES, DEFAULT_CHAT_THEME_ID, getChatTheme, getSavedChatTheme, saveChatTheme } from '../src/lib/chatThemes';

test('removed dark chat themes fall back without overwriting valid saved choices', () => {
  assert.equal(CHAT_THEMES.some(theme => theme.isDarkTheme), false);
  assert.equal(getChatTheme('midnight-academic').id, DEFAULT_CHAT_THEME_ID);
  const saved = new Map<string, string>([
    ['scholario_chat_theme_sample', 'pitch-oled'],
    ['scholario_chat_theme_default', 'soft-slate'],
  ]);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  } });
  try {
    assert.equal(getSavedChatTheme('sample'), 'soft-slate');
    saveChatTheme('midnight-academic', 'sample');
    assert.equal(saved.get('scholario_chat_theme_default'), 'soft-slate');
    saved.set('scholario_chat_theme_default', 'deep-obsidian');
    assert.equal(getSavedChatTheme('sample'), DEFAULT_CHAT_THEME_ID);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('light-only CSS cannot be changed by saved theme or system preference', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  assert.match(css, /color-scheme: only light/);
  assert.match(css, /@custom-variant dark \(&:where\(:not\(\*\)\)\)/);
  assert.doesNotMatch(css, /color-scheme:\s*dark|prefers-color-scheme:\s*dark|html\.dark/);
});
