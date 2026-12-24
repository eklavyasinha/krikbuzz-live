export interface FictionalPlayer {
  name: string;
  role: 'batter' | 'wk' | 'allrounder' | 'bowler';
  canBowl: boolean;
}

export interface FictionalSquad {
  name: string;
  shortName: string;
  players: FictionalPlayer[];
}

export const DEMO_TEAM_A: FictionalSquad = {
  name: 'Mumbai Mariners',
  shortName: 'MAR',
  players: [
    { name: 'Nikhil Sawant', role: 'batter', canBowl: false },
    { name: 'Omkar Phadke', role: 'batter', canBowl: false },
    { name: 'Tejas Bapat', role: 'batter', canBowl: false },
    { name: 'Devansh Kulkarni', role: 'wk', canBowl: false },
    { name: 'Kunal Dandekar', role: 'allrounder', canBowl: true },
    { name: 'Samarth Gadgil', role: 'allrounder', canBowl: true },
    { name: 'Pranav Patwardhan', role: 'allrounder', canBowl: true },
    { name: 'Pritam Naik', role: 'bowler', canBowl: true },
    { name: 'Ritesh Bhosale', role: 'bowler', canBowl: true },
    { name: 'Chirag Nadkarni', role: 'bowler', canBowl: true },
    { name: 'Varun Gokhale', role: 'bowler', canBowl: true },
  ],
};

export const DEMO_TEAM_B: FictionalSquad = {
  name: 'Bengaluru Blazers',
  shortName: 'BLZ',
  players: [
    { name: 'Zubin Mistry', role: 'batter', canBowl: false },
    { name: 'Tanmay Iyengar', role: 'batter', canBowl: false },
    { name: 'Hriday Subramanian', role: 'batter', canBowl: false },
    { name: 'Prashant Prabhu', role: 'wk', canBowl: false },
    { name: 'Faizan Merchant', role: 'allrounder', canBowl: true },
    { name: 'Sahil Chatterjee', role: 'allrounder', canBowl: true },
    { name: 'Nitin Murthy', role: 'allrounder', canBowl: true },
    { name: 'Sujay Shenoy', role: 'bowler', canBowl: true },
    { name: 'Raghav Krishnan', role: 'bowler', canBowl: true },
    { name: 'Tushar Kamath', role: 'bowler', canBowl: true },
    { name: 'Harish Gowda', role: 'bowler', canBowl: true },
  ],
};

export const DEMO_MATCH_ID = 'demo';
export const DEMO_MATCH_TITLE = 'Mumbai Mariners vs Bengaluru Blazers · T20 Live';
