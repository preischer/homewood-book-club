// The club's starting record. It is written once, the first time a member signs in
// and the club has no saved data yet. After that, everything is edited on the site.
export function seedClub() {
  const book = (id, title, author, status, extra = {}) => ({
    id, title, author, pages: 0, grId: '', status, by: '', addedAt: 0,
    votes: {}, progress: {}, ratings: {}, questions: [], ...extra
  });
  return {
    name: 'Homewood Book Club',
    members: {},
    books: [
      book('james', 'James', 'Percival Everett', 'current', {startedAt: 0}),
      book('dcc', 'Dungeon Crawler Carl', 'Matt Dinniman', 'planned', {when: 'April, first or second weekend', order: 1}),
      book('calamity', 'The Calamity Club', '', 'planned', {when: 'June', order: 2})
    ],
    meetings: [
      {id: 'jan', date: '2027-01-18', time: '', place: '', host: '', bookId: 'james', notes: '', rsvp: {}}
    ]
  };
}
