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
