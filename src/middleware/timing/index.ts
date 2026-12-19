import type { TimingVariables } from './timing'

export { TimingVariables }
export { timing, setMetric, startTime, endTime, wrapTime } from './timing'

declare module '../../context' {
  interface ContextVariableMap extends TimingVariables {}
}
