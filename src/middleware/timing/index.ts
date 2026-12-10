import type { TimingVariables } from './timing'

export { TimingVariables }
export { timing, setMetric, startTime, endTime, wrapTime } from './timing'

declare module '../../index.js' {
  interface ContextVariableMap extends TimingVariables {}
}
