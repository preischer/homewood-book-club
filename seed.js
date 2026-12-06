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
      book('calamity', 'The Calamity Club', '', 'planned', {when: 'June', order: 2}),
      book('striptease', 'Strip Tease', 'Carl Hiaasen', 'finished', {finishedAt: new Date(2026, 11, 6).getTime()}),
      // 2024 books: the month each was read isn't recorded, so the shelf shows the year only.
      book('great-believers', 'The Great Believers', 'Rebecca Makkai', 'finished', {readIn: '2024', finishedAt: new Date(2024, 11, 31).getTime() - 1}),
      book('klara', 'Klara and the Sun', 'Kazuo Ishiguro', 'finished', {readIn: '2024', finishedAt: new Date(2024, 11, 31).getTime() - 2}),
      book('sun-also-rises', 'The Sun Also Rises', 'Ernest Hemingway', 'finished', {readIn: '2024', finishedAt: new Date(2024, 11, 31).getTime() - 3}),
      book('tom-lake', 'Tom Lake', 'Ann Patchett', 'finished', {readIn: '2024', finishedAt: new Date(2024, 11, 31).getTime() - 4})
    ],
    meetings: [
      {id: 'dec', date: '2026-12-06', time: '', place: '', host: '', bookId: 'striptease', notes: '', rsvp: {}},
      {id: 'jan', date: '2027-01-18', time: '', place: '', host: '', bookId: 'james', notes: '', rsvp: {}}
    ],
    settings: {anonVotes: false, rotation: [], skip: [], turn: ''},
    polls: [
      {id: 'april', title: 'April meeting', bookId: 'dcc', place: '', by: '', at: 0, votes: {}, options: [
        {id: 'a3', date: '2027-04-03', time: ''}, {id: 'a4', date: '2027-04-04', time: ''},
        {id: 'a10', date: '2027-04-10', time: ''}, {id: 'a11', date: '2027-04-11', time: ''}
      ]}
    ]
  };
}
