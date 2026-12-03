import { notFound } from 'next/navigation';
import CanvasEditor from '@/components/canvas/CanvasEditor';
import { getCanvas } from '@/lib/canvases';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ id: string }> };

export default async function CanvasPage({ params }: Props) {
  const { id } = await params;
  const found = await getCanvas(id).catch(() => null);
  if (!found) notFound();

  return (
    <CanvasEditor
      canvasId={found.canvas.id}
      name={found.canvas.name}
      scene={{ elements: found.scene.elements, appState: found.scene.appState }}
    />
  );
}
