import { Button } from '../components/ui';
import { PageHero } from '../components/premium';

export default function NotFound() {
  return (
    <PageHero underHeader size="xl" scene="collision" accent="molten" index="404" eyebrow="Ring out"
      title={<><span className="text-outline-molten">404</span><br />Out of the stadium</>}
      lead="This page has left the stadium. It may have moved, or never existed."
      actions={<><Button to="/" accent="molten" arrow>Back to home</Button><Button to="/watch" variant="secondary">Watch matches</Button></>} />
  );
}
