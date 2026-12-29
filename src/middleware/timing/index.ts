import type { TimingVariables } from './timing'

export { TimingVariables }
export { timing, setMetric, startTime, endTime, wrapTime } from './timing'
import type {} from '../..'

declare module '../..' {
  interface ContextVariableMap extends TimingVariables {}
}
