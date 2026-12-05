// Human names for wallets: a generated alias per address (same wallet, same name, everywhere), a claimed handle
// when the player has one, and a short wallet tail only when two names clash at the same table.
import { hash } from './format.ts'

const ADJ = [
  'Velvet', 'Silent', 'Crooked', 'Golden', 'Hollow', 'Lucky', 'Midnight', 'Neon', 'Quiet', 'Rusty',
  'Scarlet', 'Shady', 'Silver', 'Sly', 'Smoky', 'Stone', 'Sunny', 'Swift', 'Twin', 'Wild',
  'Amber', 'Ashen', 'Bold', 'Brass', 'Bright', 'Calm', 'Clever', 'Cobalt', 'Copper', 'Cosmic',
  'Crimson', 'Dapper', 'Dusty', 'Electric', 'Emerald', 'Fancy', 'Feral', 'Fickle', 'Frosty', 'Gentle',
  'Gilded', 'Glass', 'Grim', 'Hazy', 'Icy', 'Indigo', 'Iron', 'Jade', 'Jolly', 'Keen',
  'Lunar', 'Marble', 'Mellow', 'Misty', 'Molten', 'Nimble', 'Noble', 'Obsidian', 'Onyx', 'Pale',
  'Plush', 'Polished', 'Proud', 'Quick', 'Rapid', 'Restless', 'Royal', 'Ruby', 'Sable', 'Salty',
  'Sapphire', 'Secret', 'Sharp', 'Shiny', 'Sleek', 'Sleepy', 'Smooth', 'Solar', 'Spicy', 'Steady',
  'Stormy', 'Sugar', 'Tidy', 'Tiny', 'Topaz', 'Velour', 'Violet', 'Wicked', 'Windy', 'Witty',
  'Woolly', 'Zesty', 'Brave', 'Cheeky', 'Dandy', 'Eager', 'Faded', 'Lazy', 'Lofty', 'Merry',
]
const NOUN = [
  'Fox', 'Raven', 'Viper', 'Lynx', 'Otter', 'Badger', 'Heron', 'Jackal', 'Mantis', 'Panther',
  'Cobra', 'Falcon', 'Gecko', 'Hare', 'Ibis', 'Koala', 'Lemur', 'Magpie', 'Moth', 'Newt',
  'Ocelot', 'Owl', 'Puma', 'Quail', 'Rook', 'Shark', 'Sphinx', 'Stoat', 'Swan', 'Tiger',
  'Toad', 'Wolf', 'Wren', 'Yak', 'Bison', 'Crane', 'Dingo', 'Eagle', 'Ferret', 'Gazelle',
  'Hawk', 'Hyena', 'Iguana', 'Jaguar', 'Kestrel', 'Lion', 'Mink', 'Moose', 'Narwhal', 'Orca',
  'Parrot', 'Pelican', 'Python', 'Rabbit', 'Salmon', 'Scorpion', 'Seal', 'Sparrow', 'Squid', 'Stag',
  'Tapir', 'Tortoise', 'Turtle', 'Walrus', 'Weasel', 'Whale', 'Zebra', 'Beetle', 'Bobcat', 'Camel',
  'Cougar', 'Coyote', 'Crow', 'Dolphin', 'Dove', 'Elk', 'Finch', 'Goose', 'Hornet', 'Kraken',
  'Llama', 'Mamba', 'Marten', 'Monkey', 'Mule', 'Osprey', 'Panda', 'Pigeon', 'Possum', 'Puffin',
  'Raccoon', 'Shrike', 'Skunk', 'Sloth', 'Spider', 'Starling', 'Swift', 'Termite', 'Vulture', 'Wombat',
]

/** "Velvet Fox": stable per wallet. */
export function aliasFor(wallet: string): string {
  const h = hash(wallet)
  return `${ADJ[h % ADJ.length]} ${NOUN[Math.floor(h / ADJ.length) % NOUN.length]}`
}

/** One label per wallet at a table, always unique: @handle, else alias, plus " ·abcd" on clashing aliases only. */
export function tableLabels(wallets: string[], handles: Record<string, string> = {}): string[] {
  const base = wallets.map((w) => (handles[w] ? `@${handles[w]}` : aliasFor(w)))
  const count = new Map<string, number>()
  for (const b of base) count.set(b, (count.get(b) ?? 0) + 1)
  return base.map((b, i) => ((count.get(b) ?? 0) > 1 ? `${b} ·${wallets[i].slice(-4)}` : b))
}
