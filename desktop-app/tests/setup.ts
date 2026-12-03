import '@testing-library/jest-dom';

// Mock electronAPI for tests
Object.defineProperty(window, 'electronAPI', {
  value: {
    invoke: vi.fn(),
    on: vi.fn(() => () => {}),
    send: vi.fn(),
    once: vi.fn(),
    getVersion: vi.fn(() => Promise.resolve('1.0.0-test')),
  },
  writable: true,
});

// Mock chrome.runtime for tests
Object.defineProperty(window, 'chrome', {
  value: {
    runtime: {
      onInstalled: { addListener: vi.fn() },
      getManifest: vi.fn(() => ({ version: '1.0.0' })),
      id: 'test-extension-id',
      offscreen: {
        createDocument: vi.fn(),
        closeDocument: vi.fn(),
        hasDocument: vi.fn(() => Promise.resolve(false)),
      },
      action: {
        setIcon: vi.fn(),
        setBadgeText: vi.fn(),
        setBadgeBackgroundColor: vi.fn(),
      },
      scripting: {
        executeScript: vi.fn(),
      },
    },
  },
  writable: true,
});

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
});
