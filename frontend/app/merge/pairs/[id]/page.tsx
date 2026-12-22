import { redirect } from 'next/navigation';

// A pair's page opens on its analysis report
export default async function MergePairPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/merge/pairs/${id}/report`);
}
