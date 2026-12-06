import { describe, it, expect } from 'vitest';
import { toAppError } from './app-error';

describe('toAppError', () => {
  it('maps HTTP 404 to notFound and keeps the operation and status', () => {
    const e = toAppError('deployment.brand', { status: 404, error: { detail: 'gone' } });
    expect(e.kind).toBe('notFound');
    expect(e.status).toBe(404);
    expect(e.operation).toBe('deployment.brand');
    expect(e.message).toBe('gone');
  });

  it('reads the reason from a problem response that carries only a title', () => {
    const e = toAppError('catalog.propose', { status: 409, error: { title: 'Agent already waits on a change.' } });
    expect(e.kind).toBe('conflict');
    expect(e.message).toBe('Agent already waits on a change.');
  });

  it('maps HTTP 400 to validation', () => {
    expect(toAppError('deployment.modules', { status: 400 }).kind).toBe('validation');
  });

  it('maps HTTP 409 to conflict', () => {
    expect(toAppError('deployment.modules', { status: 409 }).kind).toBe('conflict');
  });

  it('maps status 0 to network', () => {
    expect(toAppError('deployment.brand', { status: 0 }).kind).toBe('network');
  });

  it('folds a raw invoke string rejection into an unexpected AppError', () => {
    const e = toAppError('deployment.brand', 'boom from rust');
    expect(e.kind).toBe('unexpected');
    expect(e.message).toBe('boom from rust');
    expect(e.operation).toBe('deployment.brand');
  });
});
