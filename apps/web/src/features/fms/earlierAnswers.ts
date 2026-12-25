import { createContext, useContext } from "react";

/**
 * Opens what happened before the work being done, over the form being filled,
 * on a phone. Null when there is nothing or it already stands beside the form.
 */
export const FmsEarlierAnswersContext = createContext<(() => void) | null>(null);

export const useFmsEarlierAnswers = () => useContext(FmsEarlierAnswersContext);
