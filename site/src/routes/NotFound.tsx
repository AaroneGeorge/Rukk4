import { Link } from 'react-router';
import { Stamp } from '../components/Stamp';

export function NotFound() {
  return (
    <>
      <Stamp kind="refused" line="NO SUCH PAGE" tilt={-6} className="lost-stamp" />
      <h1>No such page</h1>
      <p>
        This page is not in the chequebook. <Link to="/">Back to the board</Link>.
      </p>
    </>
  );
}
