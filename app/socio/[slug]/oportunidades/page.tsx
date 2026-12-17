import type { Metadata } from 'next';

import SocioEntry from '../SocioEntry';
import SocioOportunidadesPage from '../../oportunidades/page';

/** `/socio/<slug>/oportunidades` — la misma pantalla, sin perder la URL del socio. */

export const metadata: Metadata = {
  title: 'Panel Socios | Rix7',
  robots: { index: false, follow: false },
};

export default function OportunidadesPorSlugPage({ params }: { params: { slug: string } }) {
  return (
    <SocioEntry slug={params.slug}>
      <SocioOportunidadesPage />
    </SocioEntry>
  );
}
