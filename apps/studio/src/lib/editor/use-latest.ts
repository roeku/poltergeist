import { useEffect, useRef } from 'react';
/** A ref that always holds the latest value, updated after each render so it is safe to read in effects and event handlers. */
export function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}
