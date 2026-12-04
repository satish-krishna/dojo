import { TestBed } from '@angular/core/testing';
import { PreferencesService } from './preferences.service';

describe('PreferencesService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
  });

  it('has no theme until the person picks one, so the brand default applies', () => {
    expect(TestBed.inject(PreferencesService).theme()).toBeNull();
  });

  it('persists a choice across instances', () => {
    TestBed.inject(PreferencesService).setTheme('light');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    expect(TestBed.inject(PreferencesService).theme()).toBe('light');
  });

  it('ignores corrupt stored data', () => {
    localStorage.setItem('shell.preferences', 'not json');
    expect(TestBed.inject(PreferencesService).theme()).toBeNull();
  });
});
