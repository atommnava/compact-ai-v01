import type { Metadata } from "next";
import ReviewApp from "./ReviewApp";

export const metadata: Metadata = {
  title: "Revisar memorias · PAIC",
  description: "Revisa lo que tu historial de ChatGPT dice de ti y decide qué se convierte en memoria.",
};

// Server Component: solo arma la página. Toda la interacción (leer tu archivo,
// aprobar, exportar) vive en ReviewApp, que se ejecuta en tu navegador.
export default function ReviewPage() {
  return <ReviewApp />;
}
