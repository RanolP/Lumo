import Lumo.Soundness.UnifiedInversion

/-! A handler's `for` list is a set (spec :287). With capabilities `A` and `B`, the same
handler has type `handler r [A, B]` and `handler r [B, A]`, and the two are equal up to
subtyping (`SubC.handler`). -/
namespace Lumo.Soundness.Unified.HandlerPrincipal

def unitType : VTy := .tuple []
def opA : Operation := ⟨"a", [], unitType, false⟩
def opB : Operation := ⟨"b", [], unitType, false⟩
def signature : Signature := ⟨[⟨"A", [opA]⟩, ⟨"B", [opB]⟩], []⟩

def h : Comp := .handler unitType [.mk "A" "a" [] (.ret (.tuple [])), .mk "B" "b" [] (.ret (.tuple []))]

theorem h_typed (caps : List String) (hc : caps = ["A", "B"] ∨ caps = ["B", "A"]) :
    CompTy signature [] [] [] [] [] h (.handler unitType caps) := by
  refine .handler (.tuple .nil) (by rcases hc with rfl | rfl <;> decide) (.mk [] ?_ ?_ ?_ ?_ (by decide))
  · intro cap hm
    rcases hc with rfl | rfl <;> simp at hm <;> rcases hm with rfl | rfl <;> simp [signature]
  · intro cap op ts b hm
    simp only [List.mem_cons, Clause.mk.injEq, List.not_mem_nil, or_false] at hm
    rcases hm with ⟨rfl, rfl, rfl, rfl⟩ | ⟨rfl, rfl, rfl, rfl⟩
    · exact ⟨by rcases hc with rfl | rfl <;> simp, opA, ⟨⟨"A", [opA]⟩, by simp [signature], rfl, by simp, rfl⟩, rfl⟩
    · exact ⟨by rcases hc with rfl | rfl <;> simp, opB, ⟨⟨"B", [opB]⟩, by simp [signature], rfl, by simp, rfl⟩, rfl⟩
  · rintro cap _ op o ⟨d, hd, rfl, ho, rfl⟩
    simp only [signature, List.mem_cons, List.not_mem_nil, or_false] at hd
    rcases hd with rfl | rfl <;> simp at ho <;> subst ho <;> simp [opA, opB]
  · intro cap op o b _ _ hm l _ _
    simp only [List.mem_cons, Clause.mk.injEq, List.not_mem_nil, or_false] at hm
    rcases hm with ⟨-, -, -, rfl⟩ | ⟨-, -, -, rfl⟩ <;>
    · have : o.result = unitType := by
        rcases ‹OperationAt signature cap op o› with ⟨d, hd, -, ho, -⟩
        simp only [signature, List.mem_cons, List.not_mem_nil, or_false] at hd
        rcases hd with rfl | rfl <;> simp at ho <;> subst ho <;> rfl
      rw [this]
      exact .ret (.tuple .nil)

/-- The two orders are the same type: each is a subtype of the other. -/
theorem h_orders_equal : SubC (.handler unitType ["A", "B"]) (.handler unitType ["B", "A"]) ∧
    SubC (.handler unitType ["B", "A"]) (.handler unitType ["A", "B"]) :=
  ⟨.handler (.swap _ _ _), .handler (.swap _ _ _)⟩

end Lumo.Soundness.Unified.HandlerPrincipal
