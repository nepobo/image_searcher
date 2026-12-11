export interface Attraction {
  id: string;
  name: string;
  order: number;
  createdAt: number;
}

export interface Prompt {
  id: string;
  attractionId: string;
  text: string;
  checked: boolean;
  order: number;
}
