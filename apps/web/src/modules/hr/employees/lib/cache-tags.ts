/**
 * The employees reads' cache tag: every list read carries it and every employee write expires it.
 * Other modules that create or link employees (recruitment, plan T12) expire it through HR's front door.
 */
export const EMPLOYEES_TAG = 'hr-employees';
