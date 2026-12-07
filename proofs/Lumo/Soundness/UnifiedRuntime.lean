import Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

mutual
def Val.FrameFree : Val → Prop
  | .var _ | .tag _ | .cap _ _ _ => True
  | .tuple vs => Vals.FrameFree vs
  | .thunk c => FrameFree c
  | .roll _ _ v | .unroll v => v.FrameFree
def Vals.FrameFree : List Val → Prop
  | [] => True
  | v :: vs => v.FrameFree ∧ Vals.FrameFree vs
def FrameFree : Comp → Prop
  | .var _ => True
  | .ret v | .force v | .abort v | .abortAt _ v | .drop v => v.FrameFree
  | .letE c b => FrameFree c ∧ FrameFree b
  | .fn _ _ _ b => FrameFree b
  | .app f vs cs => FrameFree f ∧ Vals.FrameFree vs ∧ Comps.FrameFree cs
  | .global _ caps => Vals.FrameFree caps
  | .bundle fs => Fields.FrameFree fs
  | .bundleApp c _ => FrameFree c
  | .matchE v bs => v.FrameFree ∧ Cases.FrameFree bs
  | .dup v b => v.FrameFree ∧ FrameFree b
  | .handler _ cs => Clauses.FrameFree cs
  | .withE k => Block.FrameFree k
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ _ _ _ => False
def Comps.FrameFree : List Comp → Prop
  | [] => True
  | c :: cs => FrameFree c ∧ Comps.FrameFree cs
def Fields.FrameFree : List (String × Comp) → Prop
  | [] => True
  | (_, c) :: fs => FrameFree c ∧ Fields.FrameFree fs
def Cases.FrameFree : List (Pat × Comp) → Prop
  | [] => True
  | (_, c) :: cs => FrameFree c ∧ Cases.FrameFree cs
def Clauses.FrameFree : List Clause → Prop
  | [] => True
  | .mk _ _ _ b :: cs => FrameFree b ∧ Clauses.FrameFree cs
def Block.FrameFree : Block → Prop
  | .body b => FrameFree b
  | .bind _ h k => FrameFree h ∧ Block.FrameFree k
end

mutual
def RuntimeOK : Comp → Prop
  | .var _ => True
  | .ret v | .force v | .abort v | .abortAt _ v | .drop v => v.FrameFree
  | .letE c b => RuntimeOK c ∧ FrameFree b
  | .fn _ _ _ b => FrameFree b
  | .app f vs cs => RuntimeOK f ∧ Vals.FrameFree vs ∧ Comps.FrameFree cs
  | .global _ caps => Vals.FrameFree caps
  | .bundle fs => Fields.FrameFree fs
  | .bundleApp c _ => RuntimeOK c
  | .matchE v bs => v.FrameFree ∧ Cases.FrameFree bs
  | .dup v b => v.FrameFree ∧ FrameFree b
  | .handler _ cs => Clauses.FrameFree cs
  | .withE k => Block.FrameFree k
  | .perform c _ vs => c.FrameFree ∧ Vals.FrameFree vs
  | .frame _ _ cs k => Clauses.FrameFree cs ∧ Block.RuntimeOK k
/- Only the active part of a running block may hold frames. -/
def Block.RuntimeOK : Block → Prop
  | .body b => RuntimeOK b
  | .bind _ h k => RuntimeOK h ∧ Block.FrameFree k
end

/- Global declarations are checked with the complete mutually recursive signature.
The capability parameter references are the only resources available at entry. -/
def Program.WellTyped (p : Program) : Prop :=
  p.signature.WellFormed ∧ ∀ d ∈ p.declarations,
    FrameFree d.body ∧
    CompTy p.signature (refScope (parameterRefs d.capabilities)) [] [] [] []
      (.fn d.effects d.values d.computations d.body)
      (.fn d.effects d.values d.computations d.result) (refScope (parameterRefs d.capabilities))

mutual
theorem frameFree_runtimeOK (c : Comp) (h : FrameFree c) : RuntimeOK c := by
  cases c <;> simp only [FrameFree, RuntimeOK] at h ⊢
  case letE c b => exact ⟨frameFree_runtimeOK c h.1, h.2⟩
  case app f vs cs => exact ⟨frameFree_runtimeOK f h.1, h.2⟩
  case bundleApp c tag => exact frameFree_runtimeOK c h
  all_goals assumption
theorem block_frameFree_runtimeOK (k : Block) (h : Block.FrameFree k) : Block.RuntimeOK k := by
  cases k with
  | body b => exact frameFree_runtimeOK b h
  | bind ns c k => exact ⟨frameFree_runtimeOK c h.1, h.2⟩
end

end Lumo.Soundness.Unified
