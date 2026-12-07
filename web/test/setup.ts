import '@testing-library/jest-dom/vitest';

// jsdom 缺失的浏览器 API 兜底
if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

// HTMLMediaElement stub（jsdom 无真实音频）：播放器引擎依赖
if (typeof HTMLMediaElement !== 'undefined') {
  HTMLMediaElement.prototype.play = function () {
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function () {
    return undefined;
  };
  HTMLMediaElement.prototype.load = function () {
    return undefined;
  };
}