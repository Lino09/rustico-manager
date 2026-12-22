import { respuestaManifiesto } from "@/lib/apps";

export function GET() {
  return respuestaManifiesto("rustico");
}
