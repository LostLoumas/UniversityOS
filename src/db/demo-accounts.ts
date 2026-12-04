/**
 * The demo university's one-click accounts. Kept apart from the seed so the
 * browser tests can use them without loading the database code.
 */
export const DEMO_PASSWORD = "palanca2026";
export const DEMO_ACCOUNTS = [
  { email: "estudante@unipalanca.test", label: "Estudante", name: "Edvânia Sebastião" },
  { email: "docente@unipalanca.test", label: "Docente", name: "Prof. Mateus Kiala" },
  { email: "academico@unipalanca.test", label: "Área Académica", name: "Dra. Teresa Neto" },
  { email: "tesouraria@unipalanca.test", label: "Tesouraria", name: "Nelson Capita" },
  { email: "admin@unipalanca.test", label: "Administração", name: "Eng. Domingos Ndala" },
] as const;
