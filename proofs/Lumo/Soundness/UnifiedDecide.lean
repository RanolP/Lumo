import Lumo.Soundness.UnifiedSubtype

set_option linter.unusedSimpArgs false

/-! Decision procedures used by the algorithmic checker: well-formedness of types, the
abort environment of a thunk, and exhaustiveness of a match. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/-! Well-formedness. -/

/-- Membership by decidable equality; the derived `BEq` instances are not lawful. -/
def memb {α : Type} [DecidableEq α] (x : α) (l : List α) : Bool := l.any fun y => decide (x = y)

@[simp] theorem memb_iff {α : Type} [DecidableEq α] {x : α} {l : List α} : memb x l = true ↔ x ∈ l := by
  unfold memb
  rw [List.any_eq_true]
  constructor
  · rintro ⟨y, hy, he⟩; rw [decide_eq_true_iff] at he; subst he; exact hy
  · intro h; exact ⟨x, h, decide_eq_true rfl⟩

mutual
def vwf : Scope → List String → VTy → Bool
  | _, _, .tag _ | _, _, .never => true
  | s, B, .tuple ts => vwfs s B ts
  | s, B, .union a b => vwf s B a && vwf s B b
  | _, B, .var x => decide (x ∈ B)
  | s, B, .mu x t => vwf s (x :: B) t
  | s, B, .thunk c r => inclb c s && cwf c B r
  | s, _, .cap c => memb (Resource.capability c) s
def vwfs : Scope → List String → List VTy → Bool
  | _, _, [] => true
  | s, B, t :: ts => vwf s B t && vwfs s B ts
def cwf : Scope → List String → CTy → Bool
  | s, B, .ret t => vwf s B t
  | s, B, .fn es vs cs r => es.all (fun c => memb (Resource.capability c) s) && vwfs s B vs &&
      cwfs s B cs && cwf s B r
  | s, B, .bundle fs => fieldsWF s B fs && decide ((fs.map Prod.fst).Nodup)
  | s, B, .handler r _ => vwf s B r
def cwfs : Scope → List String → List CTy → Bool
  | _, _, [] => true
  | s, B, r :: rs => cwf s B r && cwfs s B rs
def fieldsWF : Scope → List String → List (String × CTy) → Bool
  | _, _, [] => true
  | s, B, (_, r) :: fs => cwf s B r && fieldsWF s B fs
end

mutual
theorem vwf_iff : ∀ (s : Scope) (B : List String) (t : VTy), vwf s B t = true ↔ VWF s B t
  | _, _, .tag _ => by simp only [vwf, true_iff]; exact .tag
  | _, _, .never => by simp only [vwf, true_iff]; exact .never
  | s, B, .tuple ts => by
    rw [vwf, vwfs_iff]; exact ⟨.tuple, fun h => by cases h; assumption⟩
  | s, B, .union a b => by
    rw [vwf, Bool.and_eq_true, vwf_iff, vwf_iff]
    exact ⟨fun h => .union h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
  | _, B, .var x => by
    simp only [vwf, decide_eq_true_eq]; exact ⟨.var, fun h => by cases h; assumption⟩
  | s, B, .mu x t => by
    rw [vwf, vwf_iff]; exact ⟨.mu, fun h => by cases h; assumption⟩
  | s, B, .thunk c r => by
    rw [vwf, Bool.and_eq_true, inclb_iff, cwf_iff]
    exact ⟨fun h => .thunk h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
  | s, _, .cap c => by
    simp only [vwf, memb_iff]; exact ⟨.cap, fun h => by cases h; assumption⟩
theorem vwfs_iff : ∀ (s : Scope) (B : List String) (ts : List VTy), vwfs s B ts = true ↔ VWFs s B ts
  | _, _, [] => by simp only [vwfs, true_iff]; exact .nil
  | s, B, t :: ts => by
    rw [vwfs, Bool.and_eq_true, vwf_iff, vwfs_iff]
    exact ⟨fun h => .cons h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
theorem cwf_iff : ∀ (s : Scope) (B : List String) (r : CTy), cwf s B r = true ↔ CWF s B r
  | s, B, .ret t => by rw [cwf, vwf_iff]; exact ⟨.ret, fun h => by cases h; assumption⟩
  | s, B, .fn es vs cs r => by
    simp only [cwf, Bool.and_eq_true, List.all_eq_true, memb_iff, vwfs_iff, cwfs_iff, cwf_iff]
    exact ⟨fun h => .fn h.1.1.1 h.1.1.2 h.1.2 h.2,
      fun h => by cases h; exact ⟨⟨⟨by assumption, by assumption⟩, by assumption⟩, by assumption⟩⟩
  | s, B, .bundle fs => by
    simp only [cwf, Bool.and_eq_true, decide_eq_true_eq, fieldsWF_iff]
    exact ⟨fun h => .bundle h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
  | s, B, .handler r _ => by rw [cwf, vwf_iff]; exact ⟨.handler, fun h => by cases h; assumption⟩
theorem cwfs_iff : ∀ (s : Scope) (B : List String) (rs : List CTy), cwfs s B rs = true ↔ CWFs s B rs
  | _, _, [] => by simp only [cwfs, true_iff]; exact .nil
  | s, B, r :: rs => by
    rw [cwfs, Bool.and_eq_true, cwf_iff, cwfs_iff]
    exact ⟨fun h => .cons h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
theorem fieldsWF_iff : ∀ (s : Scope) (B : List String) (fs : List (String × CTy)),
    fieldsWF s B fs = true ↔ TypeFieldsWF s B fs
  | _, _, [] => by simp only [fieldsWF, true_iff]; exact .nil
  | s, B, (_, r) :: fs => by
    rw [fieldsWF, Bool.and_eq_true, cwf_iff, fieldsWF_iff]
    exact ⟨fun h => .cons h.1 h.2, fun h => by cases h; exact ⟨by assumption, by assumption⟩⟩
end

/-! The abort environment of a thunk body, computably. -/

def restrictb (A : AbortEnv) (c : Scope) : AbortEnv :=
  A.filter fun e => memb (Resource.abort e.1) c

theorem restrict_eq (A : AbortEnv) (c : Scope) : AbortEnv.restrict A c = restrictb A c := by
  unfold AbortEnv.restrict restrictb
  congr 1
  funext e
  rw [Bool.eq_iff_iff, memb_iff]
  exact @decide_eq_true_iff _ (Classical.propDecidable _)

end Lumo.Soundness.Unified
