import { SearchBar } from './SearchBar';

export function AddView() {
  return (
    <div className="add-view">
      <h1>Hinzufügen</h1>
      <p>Film oder Serie suchen und zu deiner Watchlist hinzufügen.</p>
      <SearchBar />
    </div>
  );
}
