/** Result of a form's server action. Shared by client forms and server actions. */
export type FormState = {
  ok?: string;
  error?: string;
  fieldErrors?: Record<string, string>;
  /** Changes on every response, so repeated identical messages still re-render. */
  at?: number;
};
