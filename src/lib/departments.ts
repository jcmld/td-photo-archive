// Default production departments (spec §7). Mirrors seed_default_departments() in migration 0002.
// Users can rename, add and extend these after the workspace is created.
export const DEFAULT_DEPARTMENTS: { name: string; icon: string; subs: string[] }[] = [
  { name: 'Cameras', icon: 'camera', subs: ['Camera bodies', 'Lenses', 'Tripods', 'Pedestals', 'Robotic cameras', 'CCUs', 'Platforms'] },
  { name: 'LED', icon: 'led', subs: ['Tiles', 'Processors', 'Distribution', 'Header bars', 'Ground plates', 'Curves', 'Support structures', 'Wiring'] },
  { name: 'Projection', icon: 'projector', subs: ['Projectors', 'Lenses', 'Screens', 'Towers', 'Stacking', 'Mounts'] },
  { name: 'Video Control', icon: 'switcher', subs: ['Switchers', 'Processors', 'Routers', 'Multiviewers', 'Racks', 'Playback'] },
  { name: 'Audio', icon: 'speaker', subs: ['Line arrays', 'Subwoofers', 'Front fills', 'Delay speakers', 'Consoles', 'Amplifiers', 'Microphones'] },
  { name: 'Lighting', icon: 'light', subs: ['Moving lights', 'Static fixtures', 'Consoles', 'Distribution', 'Networking', 'Followspots'] },
  { name: 'Rigging', icon: 'rigging', subs: ['Chain motors', 'Bridles', 'Shackles', 'Truss', 'Rigging points', 'Hardware'] },
  { name: 'Scenic', icon: 'scenic', subs: ['Stage sets', 'Fabrication', 'Finishes', 'Backdrops', 'Graphics'] },
  { name: 'Staging', icon: 'stage', subs: ['Decks', 'Stairs', 'Ramps', 'Platforms', 'Railings'] },
  { name: 'Power', icon: 'power', subs: ['Distribution', 'Feeder', 'Transformers', 'Cable routing'] },
  { name: 'Communications', icon: 'comms', subs: ['Intercom', 'Radios', 'Beltpacks', 'Antennas'] },
  { name: 'Networking', icon: 'network', subs: ['Switches', 'Fiber', 'Network racks', 'Signal infrastructure'] },
  { name: 'Seating', icon: 'seating', subs: ['Risers', 'Audience seating', 'Accessibility', 'Layouts'] },
  { name: 'Infrastructure', icon: 'infrastructure', subs: ['FOH', 'Backstage', 'Loading docks', 'Production offices'] },
  { name: 'Show Design', icon: 'design', subs: ['Completed rooms', 'Stage looks', 'Audience views'] },
  { name: 'Crew', icon: 'crew', subs: ['Production teams', 'Installation', 'Operations'] },
  { name: 'Safety', icon: 'safety', subs: ['Cable protection', 'Barricades', 'Access', 'Documented safety concerns'] },
];

// Initial manufacturer examples (spec §12). Names only — no specifications are ever pre-filled.
export const MANUFACTURER_SUGGESTIONS: Record<string, string[]> = {
  Cameras: ['Sony', 'Panasonic', 'Canon', 'Blackmagic Design', 'Fujinon', 'Angénieux'],
  LED: ['ROE Visual', 'Brompton Technology', 'Megapixel'],
  Projection: ['Barco', 'Christie', 'Panasonic'],
  'Video Control': ['Barco', 'Analog Way', 'Pixelhue'],
  Audio: ['L-Acoustics', 'JBL', 'Meyer Sound'],
  Lighting: ['Vari-Lite', 'Robe', 'Martin', 'Claypaky', 'ETC'],
  Rigging: ['CM', 'ChainMaster', 'Liftket'],
};
