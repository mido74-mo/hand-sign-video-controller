export type VideoAction =
  | 'play-pause'
  | 'mute-unmute'
  | 'fullscreen'
  | 'seek-forward'
  | 'seek-backward'
  | 'speed-up'
  | 'speed-down'
  | 'next'
  | 'previous'
  | 'volume-up'
  | 'volume-down';

export type VideoEvent =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; time: number }
  | { type: 'volume'; level: number }
  | { type: 'rate'; value: number }
  | { type: 'fullscreen'; active: boolean }
  | { type: 'error'; message: string };
