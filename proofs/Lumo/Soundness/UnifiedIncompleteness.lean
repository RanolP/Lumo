import Lumo.Soundness.UnifiedSoundness

/-! The type system is sound but not complete: a program that runs to a value can still
be rejected, because every match case is checked even when it cannot be reached. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def emptyProgram : Program := ⟨[], []⟩

/- The second case applies a returned tag as a function; it is never selected. -/
def unreachableBad : Comp :=
  .matchE (.tag "a") [(.tag "a", .ret (.tag "a")), (.tag "b", .app (.ret (.tag "a")) [] [])]

theorem unreachableBad_runs : Steps emptyProgram unreachableBad (.ret (.tag "a")) ∧ Terminal (.ret (.tag "a")) := by
  refine ⟨.step ?_ .refl, .ret⟩
  have := Step.matchCase (p := emptyProgram) (s := []) (allocated := []) (v := .tag "a")
    (pre := []) (pat := .tag "a") (b := .ret (.tag "a")) (post := [(.tag "b", .app (.ret (.tag "a")) [] [])])
    (captures := []) .tag rfl (fun _ _ h => by cases h) .tag .tag
  exact this

theorem ret_not_fn (h : CompTy sig s A Γ Δ es (.ret v) (.fn fs ts rs r) m) : False := by
  obtain ⟨q, mq, ⟨t, rfl, _⟩, hw⟩ := expose h
  obtain ⟨y, hy, _⟩ := subC_shape hw.sub
  cases hy

theorem unreachableBad_untyped :
    ¬ ∃ s A es r m, CompTy emptyProgram.signature s A [] [] es unreachableBad r m := by
  rintro ⟨s, A, es, r, m, h⟩
  obtain ⟨q, mq, ⟨t, mv, _, _, hc, _⟩, _⟩ := expose h
  cases hc with
  | cons _ _ hc =>
    cases hc with
    | cons _ hb _ =>
      obtain ⟨_, _, ⟨fs, ts, rs, _, _, hf, _⟩, _⟩ := expose hb
      exact ret_not_fn hf

end Lumo.Soundness.Unified
