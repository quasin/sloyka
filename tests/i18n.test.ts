import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  digestsLabel,
  errorsLabel,
  pluralize,
  resolveUiLanguage,
  sourcesLabel,
  storiesLabel,
  t,
} from '../src/shared/i18n';

test('resolveUiLanguage honors explicit setting and system locale fallback', () => {
  assert.equal(resolveUiLanguage('ru', 'en-US'), 'ru');
  assert.equal(resolveUiLanguage('en', 'ru-RU'), 'en');
  assert.equal(resolveUiLanguage('auto', 'ru-RU'), 'ru');
  assert.equal(resolveUiLanguage('auto', 'ru'), 'ru');
  assert.equal(resolveUiLanguage('auto', 'en-US'), 'en');
  assert.equal(resolveUiLanguage('auto', undefined), 'en');
  assert.equal(resolveUiLanguage(undefined, 'de-DE'), 'en');
});

test('t translates messages and interpolates parameters', () => {
  assert.equal(t('en', 'nav.forYou'), 'For You');
  assert.equal(t('ru', 'nav.forYou'), 'Для вас');
  assert.equal(t('ru', 'main.sourceAdded', { name: 'Хабр' }), 'Источник добавлен: Хабр');
  assert.equal(t('en', 'main.sourceAdded', { name: 'Habr' }), 'Added Habr');
  assert.equal(t('ru', 'tr.failed', { error: 'таймаут' }), 'Не удалось перевести: таймаут');
  // Unknown placeholders are left untouched, repeated placeholders are all replaced.
  assert.equal(t('ru', 'sub.forYou', { unread: 2, total: 5, updated: 'только что' }), 'Непрочитанных: 2 из 5 · по вашим интересам · только что');
});

test('Russian pluralization picks one/few/many forms', () => {
  assert.equal(storiesLabel('ru', 1), '1 новость');
  assert.equal(storiesLabel('ru', 2), '2 новости');
  assert.equal(storiesLabel('ru', 5), '5 новостей');
  assert.equal(storiesLabel('ru', 11), '11 новостей');
  assert.equal(storiesLabel('ru', 21), '21 новость');
  assert.equal(storiesLabel('ru', 22), '22 новости');
  assert.equal(storiesLabel('ru', 0), '0 новостей');
  assert.equal(sourcesLabel('ru', 3), '3 источника');
  assert.equal(errorsLabel('ru', 1), '1 ошибка');
  assert.equal(digestsLabel('ru', 4), '4 дайджеста');
  assert.equal(pluralize('en', 1, { en: ['story', 'stories'], ru: ['a', 'b', 'c'] }), '1 story');
  assert.equal(pluralize('en', 2, { en: ['story', 'stories'], ru: ['a', 'b', 'c'] }), '2 stories');
});
