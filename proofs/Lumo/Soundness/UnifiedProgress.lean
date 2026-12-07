import Lumo.Soundness.UnifiedTheorems
import Lumo.Soundness.UnifiedRuntime

namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

def CTy.kind : CTy → Nat
  | .ret _ => 0
  | .fn .. => 1
  | .bundle _ => 2
  | .handler _ _ => 3
  | .bot_c => 5

def OnlyMu (x : String) (body : VTy) : VTy → Prop
  | .bot_v => True
  | .union a b => OnlyMu x body a ∧ OnlyMu x body b
  | .mu y t => y = x ∧ t = body
  | _ => False

theorem subV_onlyMu (h : SubV a b) : ∀ x t, OnlyMu x t b → OnlyMu x t a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [OnlyMu]
  all_goals grind

theorem val_roll_inv (h : ValTy sig s A Γ Δ v T m) :
    ∀ w x t y b, v = .roll y b w → OnlyMu x t T → ValTy sig s A Γ Δ w (t.subst x (.mu x t)) m := by
  val_rec (fun s A Γ Δ v T m _ => ∀ w x t y b, v = .roll y b w → OnlyMu x t T →
      ValTy sig s A Γ Δ w (t.subst x (.mu x t)) m)
    (fun _ _ _ _ _ _ _ _ _ => True) h
  case vroll =>
    intros; rename_i hv _ w x t y b he hm
    cases he
    rcases hm with ⟨rfl, rfl⟩
    exact hv
  case vsub =>
    intros; rename_i hv hs wf hmm hm' ih w x t y b he hm
    have hw := ih w x t y b he (subV_onlyMu hs x t hm)
    exact .sub hw .refl (VWF.suffix hmm (ValTy.regular hw)) hmm hm'
  all_goals intros
  all_goals first | trivial | simp_all

theorem shape_mu_inv (h : Shape T v) :
    ∀ x t, OnlyMu x t T → ∃ y u w, v = .roll y u w ∧ Shape (t.subst x (.mu x t)) w := by
  induction h using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try trivial
  case roll hv ih =>
    intro x t hm
    rcases hm with ⟨rfl, rfl⟩
    exact ⟨_, _, _, rfl, hv⟩
  case sub hv hs ih =>
    intro x t hm
    exact ih x t (subV_onlyMu hs x t hm)
  all_goals intros; simp_all [OnlyMu]

theorem normalize_val (h : ValTy sig s A Γ Δ v t m) :
    Γ = [] → Δ = [] →
      ∃ w, ValueEval v w ∧ ValTy sig s A [] [] w t m ∧ Shape t w := by
  refine ValTy.rec
    (motive_1 := fun s A Γ Δ v t m _ => Γ = [] → Δ = [] →
      ∃ w, ValueEval v w ∧ ValTy sig s A [] [] w t m ∧ Shape t w)
    (motive_2 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun s A Γ Δ vs ts m _ => Γ = [] → Δ = [] →
      ∃ ws, ValuesEval vs ws ∧ ValsTy sig s A [] [] ws ts m ∧ Shapes ts ws)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  case refine_1 => simp_all
  case refine_2 => exact ⟨_, .tag, .tag, .tag⟩
  case refine_3 => subst_vars; exact ⟨_, .cap, .cap (by assumption) (by assumption), .cap⟩
  case refine_4 =>
    rename_i hh ih hg hd
    obtain ⟨ws, he, ht, hs⟩ := ih hg hd
    exact ⟨_, .tuple he, .tuple ht, .tuple hs⟩
  case refine_5 =>
    rename_i hi hw hb ih hg hd
    subst_vars
    exact ⟨_, .thunk, .thunk hi hw hb, .thunk⟩
  case refine_6 =>
    rename_i wf hv ih hg hd
    obtain ⟨w, he, ht, hs⟩ := ih hg hd
    exact ⟨_, .roll he, .roll wf ht, .roll hs⟩
  case refine_7 =>
    rename_i hv wf hwu ih hg hd
    obtain ⟨w, he, ht, hs⟩ := ih hg hd
    obtain ⟨_, _, payload, rfl, hp⟩ := shape_mu_inv hs _ _ ⟨rfl, rfl⟩
    exact ⟨_, .unroll he, val_roll_inv ht _ _ _ _ _ rfl ⟨rfl, rfl⟩, hp⟩
  case refine_8 =>
    rename_i hv hs wf hmm hm' ih hg hd
    obtain ⟨w, he, ht, hp⟩ := ih hg hd
    exact ⟨_, he, .sub ht hs wf hmm hm', .sub hp hs⟩
  case refine_9 => subst_vars; simp_all
  case refine_33 => exact ⟨[], .nil, .nil, .nil⟩
  case refine_34 =>
    rename_i hv ht hm ihv iht hg hd
    obtain ⟨w, he, ht, hp⟩ := ihv hg hd
    obtain ⟨ws, hes, hts, hps⟩ := iht hg hd
    exact ⟨w :: ws, .cons he hes, .cons ht hts hm, .cons hp hps⟩

theorem valueEval_deterministic (h : ValueEval v w) :
    ∀ w', ValueEval v w' → w' = w := by
  induction h using ValueEval.rec
    (motive_2 := fun vs ws _ => ∀ ws', ValuesEval vs ws' → ws' = ws)
  all_goals intros
  all_goals rename_i hh
  all_goals cases hh
  all_goals try simp_all
  all_goals grind

theorem valueEval_preservation (h : ValTy sig s A [] [] v t m) (he : ValueEval v w) :
    ValTy sig s A [] [] w t m := by
  obtain ⟨w', he', ht, _⟩ := normalize_val h rfl rfl
  have eq := valueEval_deterministic he' w he
  simpa only [eq] using ht

def HasKind (k : Nat) : VTy → Prop
  | .bot_v => True
  | .union a b => HasKind k a ∧ HasKind k b
  | .thunk _ => k = 0
  | .mu .. => k = 1
  | .tuple _ => k = 2
  | .tag _ => k = 3
  | .cap _ => k = 4
  | .var _ => False

theorem subV_kind (h : SubV a b) : ∀ k, HasKind k b → HasKind k a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [HasKind]
  all_goals grind

theorem shape_thunk (h : Shape t v) : HasKind 0 t → ∃ c, v = .thunk c := by
  induction h using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try trivial
  case sub hv hs ih => exact fun hk => ih (subV_kind hs 0 hk)
  all_goals simp_all [HasKind]

theorem shape_cap (h : Shape t v) : HasKind 4 t → ∃ l a cap, v = .cap l a cap := by
  induction h using Shape.rec (motive_2 := fun _ _ _ => True)
  all_goals try trivial
  case sub hv hs ih => exact fun hk => ih (subV_kind hs 4 hk)
  all_goals simp_all [HasKind]

/- No closed value has the value bottom. -/
theorem closed_bot_v_absurd (h : ValTy sig s A [] [] v .bot_v m) : False := by
  obtain ⟨w, _, _, hs⟩ := normalize_val h rfl rfl
  obtain ⟨c, rfl⟩ := shape_thunk hs trivial
  obtain ⟨_, _, _, he⟩ := shape_cap hs trivial
  cases he

theorem closed_vals_bot_v_absurd (h : ValsTy sig s A [] [] vs ts m) (hb : .bot_v ∈ ts) : False := by
  induction vs generalizing ts m with
  | nil => cases h; cases hb
  | cons v vs ih =>
    cases h with
    | cons hv hs _ =>
      rcases List.mem_cons.mp hb with rfl | hb
      · exact closed_bot_v_absurd hv
      · exact ih hs hb

def OnlyCap (ref : CapRef) : VTy → Prop
  | .bot_v => True
  | .union a b => OnlyCap ref a ∧ OnlyCap ref b
  | .cap c => c = ref
  | _ => False

theorem subV_onlyCap (h : SubV a b) : ∀ ref, OnlyCap ref b → OnlyCap ref a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [OnlyCap]
  all_goals grind

theorem val_cap_ref (h : ValTy sig s A Γ Δ v t m) :
    ∀ l a cap ref, v = .cap l a cap → OnlyCap ref t →
      ref = .local l a cap ∧ Resource.capability ref ∈ s := by
  val_rec (fun s _ _ _ v t _ _ => ∀ l a cap ref, v = .cap l a cap → OnlyCap ref t →
      ref = .local l a cap ∧ Resource.capability ref ∈ s)
    (fun _ _ _ _ _ _ _ _ _ => True) h
  case vcap =>
    intros; rename_i hm hms l a cap ref he hr
    cases he
    change _ = ref at hr
    cases hr
    exact ⟨rfl, hms.subset hm⟩
  case vsub =>
    intros; rename_i hv hs wf _ _ ih l a cap ref he hr
    exact ih l a cap ref he (subV_onlyCap hs ref hr)
  all_goals intros
  all_goals first | trivial | simp_all

theorem normalize_cap (h : ValTy sig s A [] [] v (.cap ref) m) :
    ∃ l a cap, ValueEval v (.cap l a cap) ∧ ref = .local l a cap ∧
      Resource.capability ref ∈ s := by
  obtain ⟨w, he, ht, hs⟩ := normalize_val h rfl rfl
  obtain ⟨l, a, cap, rfl⟩ := shape_cap hs rfl
  obtain ⟨hr, hm⟩ := val_cap_ref ht l a cap ref rfl rfl
  exact ⟨l, a, cap, he, hr, hm⟩

theorem normalize_cap_values (h : ValsTy sig s A [] [] caps (refs.map VTy.cap) m) :
    ∃ caps', ValuesEval caps caps' ∧ CapValues caps' refs := by
  induction refs generalizing caps m with
  | nil => cases h; exact ⟨[], .nil, .nil⟩
  | cons ref refs ih =>
    cases h with
    | cons hv hs _ =>
      obtain ⟨l, a, cap, he, rfl, hm⟩ := normalize_cap hv
      obtain ⟨caps', hes, hc⟩ := ih hs
      exact ⟨_, .cons he hes, .cons hc⟩

def CTy.valueArity : CTy → Nat
  | .fn _ vs _ _ => vs.length
  | _ => 0

def CTy.compArity : CTy → Nat
  | .fn _ _ cs _ => cs.length
  | _ => 0

def CTy.bundleTags : CTy → List String
  | .bundle fs => fs.map Prod.fst
  | _ => []

/- Above anything but the computation bottom, subtyping keeps the layout. -/
theorem subC_layout (h : SubC a b) (ha : a ≠ .bot_c) :
    a.kind = b.kind ∧ a.valueArity = b.valueArity ∧
      a.compArity = b.compArity ∧ a.bundleTags = b.bundleTags := by
  refine SubC.rec
    (motive_1 := fun _ _ _ => True)
    (motive_2 := fun a b _ => a ≠ .bot_c → a.kind = b.kind ∧ a.valueArity = b.valueArity ∧
      a.compArity = b.compArity ∧ a.bundleTags = b.bundleTags)
    (motive_3 := fun as bs _ => as.length = bs.length)
    (motive_4 := fun as bs _ => as.length = bs.length)
    (motive_5 := fun as bs _ => as.map Prod.fst = bs.map Prod.fst)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?trans ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h ha
  case trans =>
    intro _ b _ h1 _ ih1 ih2 ha
    have hb : b ≠ CTy.bot_c := fun hb => ha (by subst hb; exact h1.bot_inv)
    obtain ⟨a1, a2, a3, a4⟩ := ih1 ha
    obtain ⟨b1, b2, b3, b4⟩ := ih2 hb
    exact ⟨a1.trans b1, a2.trans b2, a3.trans b3, a4.trans b4⟩
  all_goals intros
  all_goals simp_all [CTy.kind, CTy.valueArity, CTy.compArity, CTy.bundleTags]

def Comp.kind : Comp → Nat
  | .ret _ => 0
  | .fn .. => 1
  | .bundle _ => 2
  | .handler _ _ => 3
  | _ => 4

def Comp.valueArity : Comp → Nat
  | .fn _ vs _ _ => vs.length
  | _ => 0

def Comp.compArity : Comp → Nat
  | .fn _ _ cs _ => cs.length
  | _ => 0

def Comp.bundleTags : Comp → List String
  | .bundle fs => fs.map Prod.fst
  | _ => []

theorem fields_labels (h : FieldsTy sig s A Γ Δ es fs ts m) :
    fs.map Prod.fst = ts.map Prod.fst := by
  refine FieldsTy.rec (motive_1 := fun _ _ _ _ _ _ _ _ => True) (motive_2 := fun _ _ _ _ _ _ _ _ _ => True) (motive_3 := fun _ _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ fs ts _ _ => fs.map Prod.fst = ts.map Prod.fst)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals simp_all

theorem terminal_layout' (h : CompTy sig s A Γ Δ es c r m) :
    Terminal c → r ≠ .bot_c ∧ c.kind = r.kind ∧ c.valueArity = r.valueArity ∧
      c.compArity = r.compArity ∧ c.bundleTags = r.bundleTags := by
  comp_rec (fun _ _ _ _ _ _ _ _ => True) (fun _ _ _ _ _ c r _ _ => Terminal c → r ≠ .bot_c ∧
      c.kind = r.kind ∧ c.valueArity = r.valueArity ∧ c.compArity = r.compArity ∧
      c.bundleTags = r.bundleTags) h
  case cret => intros; exact ⟨by simp, rfl, rfl, rfl, rfl⟩
  case cfn => intros; exact ⟨by simp, rfl, rfl, rfl, rfl⟩
  case cbundle =>
    intros
    exact ⟨by simp, rfl, rfl, rfl, fields_labels (by assumption)⟩
  case chandler => intros; exact ⟨by simp, rfl, rfl, rfl, rfl⟩
  case csub =>
    intros; rename_i hs _ _ _ ih ht
    obtain ⟨hq, h1, h2, h3, h4⟩ := ih ht
    obtain ⟨k1, k2, k3, k4⟩ := subC_layout hs hq
    exact ⟨fun hb => hq (by subst hb; exact hs.bot_inv), h1.trans k1, h2.trans k2, h3.trans k3,
      h4.trans k4⟩
  case ceff => intros; rename_i ih ht; exact ih ht
  case cplain => intros; rename_i ih ht; exact ih ht
  case cbot => intros; rename_i ih ht; exact ih ht
  all_goals intros
  all_goals try trivial
  all_goals rename_i ht
  all_goals cases ht

theorem terminal_layout (h : CompTy sig s A Γ Δ es c r m) (ht : Terminal c) :
    c.kind = r.kind ∧ c.valueArity = r.valueArity ∧
      c.compArity = r.compArity ∧ c.bundleTags = r.bundleTags :=
  (terminal_layout' h ht).2

theorem vals_length (h : ValsTy sig s A Γ Δ vs ts m) : vs.length = ts.length := by
  refine ValsTy.rec (motive_1 := fun _ _ _ _ _ _ _ _ => True) (motive_2 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_3 := fun _ _ _ _ vs ts _ _ => vs.length = ts.length)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals simp_all

theorem comps_length (h : CompsTy sig s A Γ Δ cs rs m) : cs.length = rs.length := by
  refine CompsTy.rec (motive_1 := fun _ _ _ _ _ _ _ _ => True) (motive_2 := fun _ _ _ _ _ _ _ _ _ => True) (motive_3 := fun _ _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ cs rs _ _ => cs.length = rs.length) (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True) (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals simp_all

theorem cases_pattern (h : CasesTy sig s A Γ Δ es t mv bs r m) :
    ∀ pat body, (pat, body) ∈ bs → CasePattern pat := by
  refine CasesTy.rec (motive_1 := fun _ _ _ _ _ _ _ _ => True) (motive_2 := fun _ _ _ _ _ _ _ _ _ => True) (motive_3 := fun _ _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True) (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ bs _ _ _ => ∀ pat body, (pat, body) ∈ bs → CasePattern pat)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True) (motive_8 := fun _ _ _ _ _ _ _ _ _ => True) (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals try (intros; trivial)
  all_goals intros
  all_goals simp_all only [List.mem_cons, Prod.mk.injEq]
  all_goals grind

inductive Pending (sig : Signature) (s : Scope) : Comp → Prop where
  | perform : Active e → Resource.capability (.local l a cap) ∈ s →
      OperationAt sig cap op o → vs.length = o.params.length →
      Pending sig s (e.plug (.perform (.cap l a cap) op vs))
  | abort : Active e → Resource.abort l ∈ s → Pending sig s (e.plug (.abortAt l v))

def Context.comp : Context → Context → Context
  | .hole, f => f
  | .letE e b, f => .letE (e.comp f) b
  | .app e vs cs, f => .app (e.comp f) vs cs
  | .bundleApp e t, f => .bundleApp (e.comp f) t
  | .frame l ns cs e, f => .frame l ns cs (e.comp f)
  | .binding done ns e rest b, f => .binding done ns (e.comp f) rest b

theorem Context.comp_plug (e f : Context) (c : Comp) :
    (e.comp f).plug c = e.plug (f.plug c) := by
  induction e <;> simp_all [Context.comp, Context.plug]

theorem Active.comp (he : Active e) (hf : Active f) : Active (e.comp f) := by
  induction he <;> simp_all [Context.comp] <;> constructor <;> assumption

theorem Pending.context (hp : Pending sig s c) (he : Active e) : Pending sig s (e.plug c) := by
  cases hp with
  | perform hf hm ho hl =>
    rw [← Context.comp_plug]
    exact .perform (he.comp hf) hm ho hl
  | abort hf hm =>
    rw [← Context.comp_plug]
    exact .abort (he.comp hf) hm

def Advances (p : Program) (s : Scope) (c : Comp) : Prop :=
  Terminal c ∨ (∀ allocated, ∃ c', Step p s allocated c c') ∨ Pending p.signature s c

def BindingsAdvance (p : Program) (s : Scope) (bs : List Binding) : Prop :=
  (∀ l, ∃ cs, Ready l bs cs) ∨
  ∃ done ns h rest, bs = done ++ (.mk ns h :: rest) ∧ HandlersDone done ∧
    ((∀ allocated, ∃ h', Step p s allocated h h') ∨ Pending p.signature s h)

theorem advances_context (he : Active e) (hs : e.scope s = t)
    (h : (∀ allocated, ∃ c', Step p t allocated c c') ∨ Pending p.signature s c) :
    (∀ allocated, ∃ c', Step p s allocated (e.plug c) c') ∨
      Pending p.signature s (e.plug c) := by
  rcases h with hn | hp
  · left
    intro allocated
    obtain ⟨c', hc'⟩ := hn ((e.plug c).labels ++ allocated)
    exact ⟨e.plug c', .context he (hs ▸ hc')⟩
  · exact .inr (hp.context he)

theorem fresh_exists (xs : List Nat) : ∃ l, l ∉ xs := by
  have bound : ∀ k ∈ xs, k ≤ xs.foldr Nat.max 0 := by
    induction xs with
    | nil => simp
    | cons x xs ih =>
      intro k hk
      rcases List.mem_cons.mp hk with rfl | hk
      · exact Nat.le_max_left _ _
      · exact Nat.le_trans (ih k hk) (Nat.le_max_right _ _)
  exact ⟨xs.foldr Nat.max 0 + 1, fun h => by have := bound _ h; omega⟩

theorem capScope_mem (h : Resource.capability (.local k a cap) ∈ capScope l ns) :
    k = l ∧ (a, cap) ∈ ns := by
  simp only [capScope, capRefs, Effects.capRefs, List.mem_map] at h
  obtain ⟨ref, ⟨⟨a', cap'⟩, hm, he⟩, he'⟩ := h
  cases he
  cases he'
  exact ⟨rfl, hm⟩

theorem frame_pending
    (hc : FrameClausesTy p.signature s A [] [] es l r m cs ns)
    (hp : Pending p.signature (Resource.abort l :: (capScope l ns ++ s)) b) :
    (∀ allocated, ∃ c', Step p s allocated (.frame l ns cs b) c') ∨
      Pending p.signature s (.frame l ns cs b) := by
  cases hp with
  | @perform e k a cap op o vs he hm ho hl =>
    simp only [List.mem_cons, reduceCtorEq, false_or,
      List.mem_append] at hm
    rcases hm with hm | hm
    · obtain ⟨rfl, hns⟩ := capScope_mem hm
      cases hc with
      | intro _ _ complete =>
        obtain ⟨body, hb⟩ := complete a cap hns op o ho
        exact .inl fun _ => ⟨_, Step.perform he hb hl⟩
    · exact .inr (.perform (.frame he) hm ho hl)
  | @abort e k v he hm =>
    simp only [List.mem_cons, Resource.abort.injEq, List.mem_append] at hm
    rcases hm with rfl | hm | hm
    · exact .inl fun _ => ⟨_, Step.abort he⟩
    · simp [capScope, List.mem_map] at hm
    · exact .inr (.abort (.frame he) hm)

theorem bindings_runtimeOK_head (h : Bindings.RuntimeOK (.mk ns c :: bs)) : RuntimeOK c := by
  cases c <;> exact h.1

theorem handlersDone_cons (h : HandlersDone bs) :
    HandlersDone (.mk ns (.handler r cs) :: bs) := by
  intro b hb
  rcases List.mem_cons.mp hb with rfl | hb
  · exact ⟨_, _, _, rfl⟩
  · exact h b hb

theorem progress_general (h : CompTy p.signature s A Γ Δ es c r m) :
    Γ = [] → Δ = [] → RuntimeOK c → Advances p s c := by
  refine CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ _ _ => True)
    (motive_2 := fun s _ Γ Δ _ c _ _ _ => Γ = [] → Δ = [] → RuntimeOK c → Advances p s c)
    (motive_3 := fun _ _ _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    (motive_7 := fun _ _ _ _ _ _ _ _ _ => True)
    (motive_8 := fun s _ Γ Δ _ _ _ bs _ =>
      Γ = [] → Δ = [] → Bindings.RuntimeOK bs → BindingsAdvance p s bs)
    (motive_9 := fun _ _ _ _ _ _ _ _ _ _ _ => True)
    ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ ?_ h
  all_goals intros
  all_goals try trivial
  case refine_10 => subst_vars; simp_all
  case refine_11 => exact .inl .ret
  case refine_12 =>
    rename_i hc hb ihc ihb hΓ hΔ hok
    rcases ihc hΓ hΔ hok.1 with ht | hn
    · have hk := terminal_layout hc ht
      cases ht <;> simp_all [Comp.kind, CTy.kind]
      exact .inr (.inl fun _ => ⟨_, .letReturn⟩)
    · exact .inr (advances_context (e := .letE .hole _) (.letE .hole) rfl hn)
  case refine_13 =>
    rename_i v0 r0 m0 es0 hv ih hΓ hΔ hok
    subst_vars
    obtain ⟨w, he, ht, hs⟩ := normalize_val hv rfl rfl
    obtain ⟨body, rfl⟩ := shape_thunk hs rfl
    by_cases eq : v0 = Val.thunk body
    · subst_vars
      exact .inr (.inl fun _ => ⟨_, .forceThunk⟩)
    · exact .inr (.inl fun _ => ⟨_, .forceValue he eq⟩)
  case refine_14 => exact .inl .fn
  case refine_15 =>
    rename_i hf he hv hc ihf ihv ihc hΓ hΔ hok
    rcases ihf hΓ hΔ hok.1 with ht | hn
    · have hk := terminal_layout hf ht
      cases ht <;> simp_all [Comp.kind, CTy.kind]
      exact .inr (.inl fun _ => ⟨_, .beta
        ((vals_length hv).trans hk.1.symm)
        ((comps_length hc).trans hk.2.1.symm)⟩)
    · exact .inr (advances_context (e := .app .hole _ _) (.app .hole) rfl hn)
  case refine_16 =>
    rename_i caps0 m0 es0 hf hr hv hs hw ih hΓ hΔ hok
    subst_vars
    obtain ⟨caps', he, hcaps⟩ := normalize_cap_values hv
    obtain ⟨d, hd, heq⟩ := List.mem_map.mp hf
    cases heq
    by_cases eq : caps0 = caps'
    · subst_vars
      exact .inr (.inl fun _ => ⟨_, .global hd hr hcaps⟩)
    · exact .inr (.inl fun _ => ⟨_, .globalValues he eq⟩)
  case refine_17 => exact .inl .bundle
  case refine_18 =>
    rename_i ts0 m0 tag0 r0 hc hm ih hΓ hΔ hok
    rcases ih hΓ hΔ hok with ht | hn
    · have hk := terminal_layout hc ht
      cases ht <;> simp_all [Comp.kind, CTy.kind]
      have htag : tag0 ∈ ts0.map Prod.fst := List.mem_map.mpr ⟨_, hm, rfl⟩
      have hl := hk.2.2
      change _ = ts0.map Prod.fst at hl
      rw [← hl] at htag
      obtain ⟨⟨tag, body⟩, hmem, heq⟩ := List.mem_map.mp htag
      cases heq
      exact .inr (.inl fun _ => ⟨_, .bundleApp hmem⟩)
    · exact .inr (advances_context (e := .bundleApp .hole _) (.bundleApp .hole) rfl hn)
  case refine_19 =>
    rename_i v0 t0 mv0 bs0 es0 r0 m0 hv he hc _ ihv ihc hΓ hΔ hok
    subst_vars
    obtain ⟨w, heval, ht, hs⟩ := normalize_val hv rfl rfl
    by_cases eq : v0 = w
    · subst_vars
      obtain ⟨pre, pat, body, post, captures, hcases, hpre, hmatches⟩ :=
        first_match_exists _ _ (he _ hs)
      have hm : (pat, body) ∈ bs0 := by rw [hcases]; simp
      exact .inr (.inl fun _ => ⟨_, .matchCase heval hcases hpre
        (cases_pattern hc pat body hm) hmatches⟩)
    · exact .inr (.inl fun _ => ⟨_, .matchValue heval eq⟩)
  case refine_20 => exact .inr (.inl fun _ => ⟨_, .dup⟩)
  case refine_21 => exact .inr (.inl fun _ => ⟨_, .drop⟩)
  case refine_22 => exact .inl .handler
  case refine_23 =>
    rename_i bs0 s0 A0 Γ0 Δ0 es0 b0 L hw hn hh hms hb ihh ihb hΓ hΔ hok
    rcases ihh hΓ hΔ hok.1 with hr | ⟨done, ns, hc, rest, heq, hd, ha⟩
    · right; left
      intro allocated
      obtain ⟨l, hl⟩ := fresh_exists (allocated ++ Scope.labels s0 ++ (Comp.withE bs0 b0).labels)
      have hla : l ∉ allocated := fun hm => hl (by simp [hm])
      have hls : l ∉ Scope.labels s0 := fun hm => hl (by simp [hm])
      have hlf : Fresh l (.withE bs0 b0) := fun hm => hl (by simp [hm])
      obtain ⟨cs, hcs⟩ := hr l
      exact ⟨_, .destructure hla hls hlf hcs⟩
    · subst bs0
      exact .inr (advances_context (e := .binding done ns .hole rest b0)
        (.binding hd .hole) rfl ha)
  case refine_24 =>
    rename_i ha hm hv hmv ih hΓ hΔ hok
    exact .inr (.inr (.abort .hole hm))
  case refine_25 =>
    rename_i v0 ref0 m0 op0 o0 vs0 mv0 es0 hv ho hvs hw ihv ihvs hΓ hΔ hok
    subst_vars
    obtain ⟨l, a, cap, he, hr, hm⟩ := normalize_cap hv
    subst_vars
    by_cases eq : v0 = Val.cap l a cap
    · subst_vars
      exact .inr (.inr (.perform .hole hm ho (vals_length hvs)))
    · exact .inr (.inl fun _ => ⟨_, .performValue he eq⟩)
  case refine_26 =>
    rename_i hf hw hn hc hms hb ihc ihb hΓ hΔ hok
    rcases ihb hΓ hΔ hok.2 with ht | hs | hp
    · have hk := terminal_layout hb ht
      cases ht <;> simp_all [Comp.kind, CTy.kind]
      exact .inr (.inl fun _ => ⟨_, .withReturn⟩)
    · right; left
      intro allocated
      obtain ⟨b', hs⟩ := hs ((_ : Comp).labels ++ allocated)
      exact ⟨_, .context (.frame .hole) hs⟩
    · subst_vars
      exact .inr (frame_pending hc hp)
  case refine_27 => rename_i hc hs hw hmm hm' ih hΓ hΔ hok; exact ih hΓ hΔ hok
  case refine_28 => rename_i hc hi ih hΓ hΔ hok; exact ih hΓ hΔ hok
  case refine_29 => rename_i ih hΓ hΔ hok; exact ih hΓ hΔ hok
  case refine_30 => rename_i hc _ _ _ hΓ hΔ _; subst hΓ hΔ; exact (closed_bot_v_absurd hc).elim
  case refine_31 =>
    rename_i hv _ _ hb _ hΓ hΔ _; subst hΓ hΔ; exact (closed_vals_bot_v_absurd hv hb).elim
  case refine_32 => rename_i ih hΓ hΔ hok; exact ih hΓ hΔ hok
  case refine_42 => exact .inl fun _ => ⟨[], .nil⟩
  case refine_43 =>
    rename_i h0 r0 mh0 m0 bs0 ns0 hh hmh hb ihh ihb hΓ hΔ hok
    rcases ihh hΓ hΔ (bindings_runtimeOK_head hok) with ht | ha
    · have hk := terminal_layout hh ht
      cases ht <;> simp_all [Comp.kind, CTy.kind]
      rename_i hr cs
      rcases ihb hok.2 with hb | ⟨done, ns', hc', rest, heq, hd, ha⟩
      · exact .inl fun l => by
          obtain ⟨cs', hcs⟩ := hb l
          exact ⟨_, .cons hcs⟩
      · right
        refine ⟨.mk ns0 (.handler hr cs) :: done, ns', hc', rest, ?_, handlersDone_cons hd, ha⟩
        simp only [List.cons_append, heq]
    · exact .inr ⟨[], ns0, h0, bs0, rfl, by simp [HandlersDone], ha⟩

theorem progress (_hp : p.WellTyped)
    (h : CompTy p.signature [] [] [] [] [] c r m) (hok : RuntimeOK c) :
    Terminal c ∨ ∃ c', Step p [] [] c c' := by
  rcases progress_general h rfl rfl hok with ht | hn | hpending
  · exact .inl ht
  · exact .inr (hn [])
  · cases hpending with
    | perform _ hm _ _ => cases hm
    | abort _ hm => cases hm

end Lumo.Soundness.Unified
