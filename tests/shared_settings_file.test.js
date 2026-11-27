/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-shared-'));
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }), { virtual: true });
jest.mock('@electron/remote', () => ({ app: { getPath: () => mockUserData }, dialog: {} }), { virtual: true });
jest.mock('components', () => ({ FormatMessage: { string: () => '' } }), { virtual: true });
jest.mock('../src/lib/datasource_util', () => ({ defaultJVM: '', transform: x => x }));
jest.mock('../src/lib/update', () => ({ compareVersion: () => 0 }));
jest.mock('../src/lib/event_tool', () => ({ postWorkerFuc: jest.fn() }));

const { getSharedSettings, setSharedSettings } = require('../src/lib/json');

const file = path.join(mockUserData, 'shared_settings.json');
const files = () => fs.readdirSync(mockUserData).sort();

describe('the shared settings file', () => {
  beforeEach(() => {
    fs.readdirSync(mockUserData).forEach(f => fs.unlinkSync(path.join(mockUserData, f)));
  });
  afterAll(() => fs.rmSync(mockUserData, { recursive: true, force: true }));

  test('missing means no shared settings yet', () => {
    expect(getSharedSettings()).toBeNull();
    expect(files()).toEqual([]);
  });

  test('keeps what was written, with its version and time', () => {
    const settings = { profile: { sql: { remarkSeparator: ',' } } };
    expect(setSharedSettings(settings)).toBe(true);
    expect(getSharedSettings()).toEqual(settings);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(stored).toEqual({ version: 1, updatedAt: expect.any(String), settings });
    expect(files()).toEqual(['shared_settings.json']);
  });

  test('an unreadable file is kept aside, not overwritten', () => {
    fs.writeFileSync(file, '{"version": 1, "settings": {');
    expect(getSharedSettings()).toBeNull();
    const [corrupt] = files();
    expect(corrupt).toMatch(/^shared_settings\.json\.corrupt-\d+$/);
    expect(fs.readFileSync(path.join(mockUserData, corrupt), 'utf8')).toBe('{"version": 1, "settings": {');
    setSharedSettings({ a: 1 });
    expect(files()).toEqual(['shared_settings.json', corrupt]);
  });

  test('a file without settings is unreadable too', () => {
    fs.writeFileSync(file, '[]');
    expect(getSharedSettings()).toBeNull();
    expect(files()[0]).toMatch(/corrupt/);
  });
});
