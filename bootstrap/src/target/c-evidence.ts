// The keys a handler value and the bundle of its required effects are stored under at runtime: by position in the handler's type.
const instanceKey = (index: number): string => `#i${index}`;
const requiredKey = (index: number): string => `#r${index}`;

export { instanceKey, requiredKey };
