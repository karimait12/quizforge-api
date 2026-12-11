import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFolderDeleteMode } from './mode.ts';

test('delete_sets is the only destructive mode', () => {
  assert.equal(parseFolderDeleteMode('delete_sets'), 'delete_sets');
});

test('everything else defaults to the safe unfile mode', () => {
  assert.equal(parseFolderDeleteMode('unfile'), 'unfile');
  assert.equal(parseFolderDeleteMode(null), 'unfile');
  assert.equal(parseFolderDeleteMode(undefined), 'unfile');
  assert.equal(parseFolderDeleteMode(''), 'unfile');
  assert.equal(parseFolderDeleteMode('DELETE_SETS'), 'unfile');
  assert.equal(parseFolderDeleteMode('garbage'), 'unfile');
});
